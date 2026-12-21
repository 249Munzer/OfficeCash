/**
 * Sync Engine - محرك مزامنة الشبكة المحلية (P2P LAN) — البروتوكول v3
 *
 * الأمان:
 *  1) رمز المزامنة لا يُرسل أبداً عبر الشبكة. يُشتق منه مفتاح AES-256 عبر scrypt.
 *  2) رسائل الاكتشاف (UDP) تحمل "معرّف غرفة" = HMAC(المفتاح) فقط، ولا يمكن عكسه لمعرفة الرمز.
 *  3) كل رسائل WebSocket مشفّرة وموثّقة بـ AES-256-GCM. من لا يملك الرمز لا يستطيع
 *     قراءة البيانات ولا حقن لقطات مزيفة؛ أي رسالة تفشل في فك التشفير تُغلق الاتصال.
 *
 * البيانات:
 *  4) الانضمام: نسخة احتياطية ثم تبنّي بيانات المكتب المضيف بالكامل.
 *  5) الحالة المستقرة: دمج لكل صف بحسب updatedAt، وعلامات الحذف تنتشر (لا عودة للمحذوف).
 *  6) أي لقطة مرفوضة (حجم/تلف) تظهر في الحالة كـ lastError بدل الفشل الصامت.
 */

const WebSocket = require('ws');
const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');

const PROTOCOL_VERSION = 3;
const SYNC_UDP_PORT = parseInt(process.env.OFFICECASH_SYNC_UDP_PORT || '8477', 10);
const SYNC_TCP_PORT = parseInt(process.env.OFFICECASH_SYNC_TCP_PORT || '8478', 10);
const JOIN_TIMEOUT_MS = 15000;
const PING_INTERVAL_MS = 15000;
const PEER_STALE_MS = 45000;
const MESSAGE_MAX_BYTES = 64 * 1024 * 1024;
const KDF_SALT = 'officecash-sync-v3';

const EMPTY_STATE = {
  connected: false,
  peerCount: 0,
  peers: [],
  serverListening: false,
  serverPort: SYNC_TCP_PORT,
  serverError: null,
  lastError: null,
};

// ==================== التشفير ====================

function deriveKey(code) {
  return crypto.scryptSync(code, KDF_SALT, 32);
}

function roomIdFor(key) {
  return crypto.createHmac('sha256', key).update('officecash-discovery').digest('hex').slice(0, 32);
}

function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: PROTOCOL_VERSION,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  });
}

/** @returns {object|null} الرسالة بعد فك التشفير، أو null إذا كانت تالفة أو بمفتاح مختلف */
function open(key, raw) {
  try {
    const frame = JSON.parse(raw);
    if (!frame || frame.v !== PROTOCOL_VERSION || !frame.iv || !frame.tag || !frame.ct) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(frame.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(frame.tag, 'base64'));
    const pt = Buffer.concat([decipher.update(Buffer.from(frame.ct, 'base64')), decipher.final()]);
    const msg = JSON.parse(pt.toString('utf8'));
    return msg && typeof msg === 'object' ? msg : null;
  } catch {
    return null;
  }
}

class SyncEngine {
  /**
   * @param {Object} deps
   * @param {import('better-sqlite3').Database} deps.db
   * @param {() => object} deps.takeSnapshot
   * @param {(snap: object) => number} deps.mergeSnapshot - دمج وإرجاع عدد التغييرات
   * @param {(snap: object) => void} deps.adoptSnapshot - تبنّي كامل عند الانضمام
   * @param {() => Promise<unknown>} deps.beforeAdopt - نسخة احتياطية قبل التبنّي
   * @param {() => void} deps.notifyWindowsOfDataChange
   * @param {{ info: Function, warn: Function, error: Function }} deps.logger
   */
  constructor({ db, takeSnapshot, mergeSnapshot, adoptSnapshot, beforeAdopt, notifyWindowsOfDataChange, logger }) {
    this.db = db;
    this.takeSnapshot = takeSnapshot;
    this.mergeSnapshot = mergeSnapshot;
    this.adoptSnapshot = adoptSnapshot;
    this.beforeAdopt = beforeAdopt || (async () => {});
    this.notifyWindowsOfDataChange = notifyWindowsOfDataChange;
    this.logger = logger || { info() {}, warn() {}, error() {} };

    this.syncCode = '';
    this.key = null;
    this.roomId = '';
    // آلة حالات الانضمام: 'idle' | 'joining' | 'joined'
    this.joinState = 'idle';
    this.joinTimer = null;
    this.joinResolve = null;

    this.syncServer = null;
    this.udpSocket = null;
    this.discoveryTimer = null;
    this.pingTimer = null;
    this.syncPeers = new Map(); // peerId -> ws (بعد المصافحة)
    this.outgoingSockets = new Map(); // peerId -> ws (اتصالات صادرة قبل المصافحة)
    this.seenSyncIds = new Set();

    this.machineId = this.loadOrCreateMachineId();
    this.syncStatus = { ...EMPTY_STATE };

    /** @type {(status: object) => void} */
    this.onStatusChange = null;
  }

  // ==================== الحالة العامة ====================

  getState() {
    return { code: this.syncCode, ...this.syncStatus, peers: [...this.syncStatus.peers] };
  }

  loadOrCreateMachineId() {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get('machineId');
    if (row && typeof row.value === 'string' && row.value.trim()) return row.value.trim();
    const id = `${os.hostname()}-${crypto.randomBytes(5).toString('hex')}`;
    this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('machineId', id);
    return id;
  }

  getMachineId() {
    return this.machineId;
  }

  setSyncStatus(partial) {
    Object.assign(this.syncStatus, partial);
    this.syncStatus.peers = this.buildPeersList();
    this.syncStatus.peerCount = this.syncStatus.peers.length;
    this.syncStatus.connected = this.syncStatus.peers.length > 0;
    if (this.onStatusChange) this.onStatusChange(this.getState());
  }

  reportError(code, err) {
    this.logger.warn(`sync: ${code}`, err);
    this.setSyncStatus({ lastError: code });
  }

  buildPeersList() {
    const list = [];
    for (const [pid, ws] of this.syncPeers) {
      if (ws.authenticated) list.push({ id: pid, name: ws.peerName || pid });
    }
    return list;
  }

  getConnectedWs() {
    const out = new Set();
    for (const [, ws] of this.syncPeers) if (ws.authenticated) out.add(ws);
    return [...out];
  }

  // ==================== آلة حالات الانضمام ====================

  /**
   * بدء الانضمام لشبكة مكتب قائمة: نسخة احتياطية، ثم انتظار لقطة المضيف (15 ثانية كحد أقصى).
   * @returns {Promise<{ ok: boolean; error?: string }>}
   */
  async beginJoin(code) {
    const next = String(code || '').toUpperCase();
    if (this.joinTimer) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    if (this.joinResolve) {
      this.joinResolve({ ok: false, error: 'cancelled' });
      this.joinResolve = null;
    }

    await this.beforeAdopt();

    this.joinState = 'joining';
    this.setCode(next, { force: true });

    const result = await new Promise((resolve) => {
      this.joinResolve = resolve;
      this.joinTimer = setTimeout(() => {
        if (this.joinState === 'joining') {
          this.joinState = 'joined';
          this.joinResolve = null;
          this.joinTimer = null;
          resolve({ ok: false, error: 'timeout' });
        }
      }, JOIN_TIMEOUT_MS);
    });

    if (this.joinTimer) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    return result;
  }

  completeJoin(success) {
    if (this.joinState !== 'joining') return;
    this.joinState = 'joined';
    if (this.joinTimer) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    if (this.joinResolve) {
      this.joinResolve(success ? { ok: true } : { ok: false, error: 'rejected' });
      this.joinResolve = null;
    }
  }

  // ==================== الإرسال ====================

  newMsgId() {
    return `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
  }

  markSeen(id) {
    if (!id) return;
    this.seenSyncIds.add(id);
    if (this.seenSyncIds.size > 500) {
      const first = this.seenSyncIds.values().next().value;
      this.seenSyncIds.delete(first);
    }
  }

  send(ws, msg) {
    if (!this.key || ws.readyState !== WebSocket.OPEN) return;
    const frame = seal(this.key, msg);
    if (frame.length > MESSAGE_MAX_BYTES) {
      this.reportError('snapshot-too-large');
      return;
    }
    ws.send(frame);
  }

  broadcastToPeers(msg, exceptWs) {
    for (const ws of this.getConnectedWs()) {
      if (ws !== exceptWs) this.send(ws, msg);
    }
  }

  snapshotMessage() {
    return { type: 'snapshot', id: this.newMsgId(), peerId: this.getMachineId(), data: this.takeSnapshot() };
  }

  broadcastLocalChange() {
    // الجهاز المنضم لا يدفع بياناته القديمة قبل اكتمال التبنّي
    if (!this.key || this.joinState === 'joining' || this.getConnectedWs().length === 0) return;
    const msg = this.snapshotMessage();
    this.markSeen(msg.id);
    this.broadcastToPeers(msg);
  }

  // ==================== تطبيق اللقطات ====================

  applySnapshot(snap) {
    if (!snap || typeof snap !== 'object') return;
    try {
      if (this.joinState === 'joining') {
        this.adoptSnapshot(snap);
        this.notifyWindowsOfDataChange();
      } else if (this.mergeSnapshot(snap) > 0) {
        this.notifyWindowsOfDataChange();
      }
      if (this.syncStatus.lastError) this.setSyncStatus({ lastError: null });
    } catch (err) {
      this.reportError('snapshot-apply-failed', err);
    }
  }

  // ==================== اتصالات الأقران ====================

  removePeer(ws) {
    const pid = ws.peerId;
    if (pid && this.syncPeers.get(pid) === ws) this.syncPeers.delete(pid);
    if (ws._outgoingKey && this.outgoingSockets.get(ws._outgoingKey) === ws) this.outgoingSockets.delete(ws._outgoingKey);
    this.setSyncStatus({});
  }

  registerPeer(ws, msg) {
    const peerId = String(msg.peerId || '');
    if (!peerId || peerId === this.getMachineId()) return false;
    ws.peerId = peerId;
    ws.peerName = String(msg.name || peerId);
    ws.authenticated = true;
    if (ws._outgoingKey) {
      this.outgoingSockets.delete(ws._outgoingKey);
      ws._outgoingKey = null;
    }
    const previous = this.syncPeers.get(peerId);
    if (previous && previous !== ws) {
      try {
        previous.close();
      } catch {}
    }
    this.syncPeers.set(peerId, ws);
    this.setSyncStatus({});
    return true;
  }

  handleIncomingMessage(ws, raw) {
    if (Buffer.isBuffer(raw)) raw = raw.toString();
    if (!this.key) return;
    if (raw.length > MESSAGE_MAX_BYTES) {
      this.reportError('snapshot-too-large');
      return;
    }
    const msg = open(this.key, raw);
    if (!msg) {
      // رمز مختلف أو رسالة مزوّرة/تالفة: لا نتعامل مع هذا الطرف
      try {
        ws.close();
      } catch {}
      return;
    }
    ws.lastSeen = Date.now();

    switch (msg.type) {
      case 'ping':
        this.send(ws, { type: 'pong' });
        return;
      case 'pong':
        return;
      case 'hello':
        if (!this.registerPeer(ws, msg)) return;
        this.send(ws, { type: 'hello-ack', peerId: this.getMachineId(), name: os.hostname() });
        if (this.joinState !== 'joining') this.send(ws, this.snapshotMessage());
        return;
      case 'hello-ack':
        if (!this.registerPeer(ws, msg)) return;
        if (this.joinState !== 'joining') this.send(ws, this.snapshotMessage());
        return;
      case 'snapshot':
        if (!ws.authenticated) return;
        if (!msg.id || this.seenSyncIds.has(msg.id)) return;
        this.markSeen(msg.id);
        this.applySnapshot(msg.data);
        this.completeJoin(true);
        // إعادة البث لبقية الأقران لتنتشر اللقطة
        this.broadcastToPeers(msg, ws);
        return;
      default:
        return;
    }
  }

  // ==================== الخادم والاكتشاف ====================

  start() {
    this.startSyncServer();
    this.startUdpDiscovery();
    this.startPingLoop();
  }

  attachSocket(ws) {
    ws.lastSeen = Date.now();
    ws.on('message', (raw) => this.handleIncomingMessage(ws, raw));
    ws.on('close', () => this.removePeer(ws));
    ws.on('error', () => this.removePeer(ws));
  }

  startSyncServer() {
    if (this.syncServer) return;
    try {
      this.syncServer = new WebSocket.Server({ port: SYNC_TCP_PORT, maxPayload: MESSAGE_MAX_BYTES });
      this.syncServer.on('connection', (ws) => {
        // بدون رمز مزامنة لا نقبل أي اتصال
        if (!this.key) {
          ws.close();
          return;
        }
        this.attachSocket(ws);
      });
      this.syncServer.on('listening', () => this.setSyncStatus({ serverListening: true, serverError: null }));
      this.syncServer.on('error', (err) => {
        this.setSyncStatus({ serverListening: false, serverError: String((err && err.message) || err) });
      });
    } catch (err) {
      this.setSyncStatus({ serverListening: false, serverError: String((err && err.message) || err) });
    }
  }

  startUdpDiscovery() {
    if (this.udpSocket) return;
    try {
      this.udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udpSocket.on('message', (buf, rinfo) => {
        if (!this.roomId || buf.length > 2048) return;
        let msg;
        try {
          msg = JSON.parse(buf.toString());
        } catch {
          return;
        }
        if (!msg || msg.v !== PROTOCOL_VERSION || msg.room !== this.roomId) return;
        if (msg.type === 'officecash-hello') {
          const reply = Buffer.from(JSON.stringify({
            type: 'officecash-found',
            v: PROTOCOL_VERSION,
            room: this.roomId,
            peerId: this.getMachineId(),
            name: os.hostname(),
            tcpPort: SYNC_TCP_PORT,
          }));
          this.udpSocket.send(reply, rinfo.port, rinfo.address);
        } else if (msg.type === 'officecash-found') {
          this.connectToPeer(rinfo.address, String(msg.peerId || ''), String(msg.name || ''), Number(msg.tcpPort) || SYNC_TCP_PORT);
        }
      });
      this.udpSocket.on('error', (err) => this.setSyncStatus({ serverError: String((err && err.message) || err) }));
      this.udpSocket.bind(SYNC_UDP_PORT, () => this.udpSocket.setBroadcast(true));
    } catch (err) {
      this.setSyncStatus({ serverError: String((err && err.message) || err) });
    }
  }

  broadcastHello() {
    if (!this.udpSocket || !this.roomId) return;
    const data = Buffer.from(JSON.stringify({
      type: 'officecash-hello',
      v: PROTOCOL_VERSION,
      room: this.roomId,
      peerId: this.getMachineId(),
      name: os.hostname(),
      tcpPort: SYNC_TCP_PORT,
    }));
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      for (const iface of ifaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          const parts = iface.address.split('.');
          parts[3] = '255';
          this.udpSocket.send(data, SYNC_UDP_PORT, parts.join('.'));
        }
      }
    }
    this.udpSocket.send(data, SYNC_UDP_PORT, '127.0.0.1');
  }

  startDiscoveryLoop() {
    this.stopDiscoveryLoop();
    this.broadcastHello();
    this.discoveryTimer = setInterval(() => this.broadcastHello(), 5000);
  }

  stopDiscoveryLoop() {
    if (this.discoveryTimer) {
      clearInterval(this.discoveryTimer);
      this.discoveryTimer = null;
    }
  }

  // قاعدة المصافحة: الجهة ذات المعرّف الأصغر تبادر بالاتصال لمنع الازدواجية
  connectToPeer(addr, peerId, peerName, tcpPort) {
    if (!this.key) return;
    if (!peerId || peerId === this.getMachineId()) return;
    if (this.syncPeers.has(peerId) || this.outgoingSockets.has(peerId)) return;
    if (this.getMachineId() >= peerId) return;
    try {
      const ws = new WebSocket(`ws://${addr}:${tcpPort || SYNC_TCP_PORT}`, { maxPayload: MESSAGE_MAX_BYTES });
      ws.peerName = peerName || peerId;
      ws._outgoingKey = peerId;
      this.outgoingSockets.set(peerId, ws);
      ws.on('open', () => this.send(ws, { type: 'hello', peerId: this.getMachineId(), name: os.hostname() }));
      this.attachSocket(ws);
    } catch {
      this.outgoingSockets.delete(peerId);
    }
  }

  closeAllPeers() {
    for (const ws of [...this.syncPeers.values(), ...this.outgoingSockets.values()]) {
      try {
        ws.close();
      } catch {}
    }
    this.syncPeers.clear();
    this.outgoingSockets.clear();
    this.setSyncStatus({});
  }

  // ==================== Ping / Pong ====================

  startPingLoop() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      for (const ws of this.getConnectedWs()) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        if (ws.lastSeen && Date.now() - ws.lastSeen > PEER_STALE_MS) {
          try {
            ws.terminate();
          } catch {}
          continue;
        }
        this.send(ws, { type: 'ping' });
      }
    }, PING_INTERVAL_MS);
  }

  // ==================== تعيين الرمز ====================

  setCode(code, { force = false } = {}) {
    const next = String(code || '').toUpperCase();
    if (this.syncCode === next && !force) return;
    this.syncCode = next;
    this.key = next ? deriveKey(next) : null;
    this.roomId = this.key ? roomIdFor(this.key) : '';
    this.closeAllPeers();
    this.setSyncStatus({ lastError: null });
    if (this.key) this.startDiscoveryLoop();
    else this.stopDiscoveryLoop();
  }
}

module.exports = { SyncEngine, PROTOCOL_VERSION, SYNC_TCP_PORT, SYNC_UDP_PORT, seal, open, deriveKey, roomIdFor };
