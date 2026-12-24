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
// اتصال لم يُكمل المصافحة المشفّرة خلال هذه المدة يُغلق (كان يبقى مفتوحاً للأبد)
const HANDSHAKE_TIMEOUT_MS = 10000;
// ذاكرة الرسائل المرئية: صغرها (500) كان يسمح بإعادة تدوير رسالة قديمة في شبكة كبيرة فتدور بلا نهاية
const SEEN_IDS_MAX = 20000;
// قدرة المصافحة بالبصمات (تُعلن في hello؛ الأجهزة القديمة لا تعلنها فتستلم لقطة كاملة كما كان)
const DIGEST_CAP = 'digest1';
const DEFAULT_CONNECT_JITTER_MS = 2000;
const DISCOVERY_INTERVAL_MS = 5000;
// بعد تعلّم بيانات من مصافحة: بصمة للأقران بعد هدوء قصير بدل إعادة إرسال الصفوف لكل منهم.
// الانتظار حتى الهدوء (مع حد أقصى) يمنع عاصفة مراجعات بين أجهزة ما زالت في منتصف التزامن.
const RECHECK_QUIET_MS = 3000;
const RECHECK_MAX_MS = 15000;
// مقارنة دورية مع قرين عشوائي: تُصلح أي رسالة ضاعت (انقطاع لحظي، تصادم وسم)
const ANTI_ENTROPY_MS = 60000;

/** وسم قصير للجهاز في حقل via (8 أحرف بدل المعرّف الكامل: مع 100 جهاز كانت القائمة أكبر من التغيير نفسه). */
function viaTag(peerId) {
  const s = String(peerId);
  // وسم جاهز (من رسالة واردة) يبقى كما هو؛ معرّف الجهاز الحقيقي دائماً "اسم-سداسي" فلا يلتبس بوسم
  if (/^[0-9a-f]{8}$/.test(s)) return s;
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
}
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

/** عنوان البث للشبكة الفرعية من العنوان والقناع (كان يفترض /24 دائماً فيفشل الاكتشاف في شبكات /16 وغيرها). */
function broadcastAddress(address, netmask) {
  const a = String(address).split('.').map(Number);
  const m = String(netmask || '255.255.255.0').split('.').map(Number);
  if (a.length !== 4 || m.length !== 4 || a.some((x) => !(x >= 0 && x <= 255)) || m.some((x) => !(x >= 0 && x <= 255))) {
    return String(address).replace(/\.\d+$/, '.255');
  }
  return a.map((x, i) => (x & m[i]) | (~m[i] & 255)).join('.');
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
  constructor({ db, takeSnapshot, mergeSnapshot, adoptSnapshot, beforeAdopt, notifyWindowsOfDataChange, logger, tcpPort, udpPort, hostName, joinTimeoutMs, resolveCode, mergeSnapshotWithDelta, digest, connectJitterMs, antiEntropyMs }) {
    this.db = db;
    this.tcpPort = tcpPort || SYNC_TCP_PORT;
    this.udpPort = udpPort || SYNC_UDP_PORT;
    this.hostName = hostName || os.hostname();
    this.joinTimeoutMs = joinTimeoutMs || JOIN_TIMEOUT_MS;
    // يعيد رمز المزامنة المحفوظ في الإعدادات: إن غيّره المدير على جهاز آخر وانتقل إلينا بالمزامنة نلحق به
    this.resolveCode = resolveCode || null;
    this.takeSnapshot = takeSnapshot;
    this.mergeSnapshot = mergeSnapshot;
    this.mergeSnapshotWithDelta = mergeSnapshotWithDelta || null;
    // بصمات المصافحة: بدونها (أو مع قرين قديم) تُرسل اللقطة الكاملة كما كان
    this.digest = digest && mergeSnapshotWithDelta ? digest : null;
    // تأخير عشوائي قبل فتح اتصال صادر: حتى لا تتصل كل أجهزة المكتب في نفس اللحظة بعد انقطاع الكهرباء
    this.connectJitterMs = connectJitterMs === undefined ? DEFAULT_CONNECT_JITTER_MS : Math.max(0, connectJitterMs);
    this.pendingConnects = new Map(); // peerId -> timer
    this.recheckTimer = null;
    this.recheckSince = 0;
    this.antiEntropyTimer = null;
    this.antiEntropyMs = antiEntropyMs || ANTI_ENTROPY_MS;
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
    this.syncStatus = { ...EMPTY_STATE, serverPort: this.tcpPort };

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
    const id = `${this.hostName}-${crypto.randomBytes(5).toString('hex')}`;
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

    // لا انضمام (ولا مسح لبيانات الجهاز) بلا نسخة احتياطية ناجحة
    const backedUp = await this.beforeAdopt();
    if (backedUp === false) return { ok: false, error: 'backup-failed' };

    this.joinState = 'joining';
    this.setCode(next, { force: true });

    const result = await new Promise((resolve) => {
      this.joinResolve = resolve;
      this.joinTimer = setTimeout(() => {
        if (this.joinState === 'joining') {
          // لا نبقى على رمز الشبكة الجديدة: على المستدعي استدعاء abortJoin للعودة للرمز السابق
          this.joinState = 'idle';
          this.joinResolve = null;
          this.joinTimer = null;
          resolve({ ok: false, error: 'timeout' });
        }
      }, this.joinTimeoutMs);
    });

    if (this.joinTimer) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    return result;
  }

  /**
   * إلغاء انضمام فاشل: العودة لرمز المكتب السابق. بدون هذا كان الجهاز يبقى على رمز الشبكة الجديدة
   * بعد انتهاء المهلة، فإذا ظهر المضيف لاحقاً دُمجت بيانات المكتب القديم (وإعداداته) في المكتب الجديد.
   */
  abortJoin(previousCode) {
    if (this.joinTimer) {
      clearTimeout(this.joinTimer);
      this.joinTimer = null;
    }
    if (this.joinResolve) {
      this.joinResolve({ ok: false, error: 'cancelled' });
      this.joinResolve = null;
    }
    this.joinState = 'idle';
    this.setCode(previousCode || '', { force: true });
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
    if (this.seenSyncIds.size > SEEN_IDS_MAX) {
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
    return { type: 'snapshot', id: this.newMsgId(), peerId: this.getMachineId(), via: this.connectedPeerIds(), data: this.takeSnapshot() };
  }

  /**
   * بث تغيير محلي. مع delta تُرسل الصفوف المتغيّرة فقط (partial)، وبدونه لقطة كاملة.
   * سابقاً كانت كل عملية ترسل القاعدة كاملة لكل قرين، ويعيد كل قرين بثها لبقية الأقران
   * (حجم القاعدة × عدد الأجهزة² لكل معاملة واحدة).
   */
  broadcastLocalChange(delta) {
    // الجهاز المنضم لا يدفع بياناته القديمة قبل اكتمال التبنّي
    if (!this.key || this.joinState === 'joining' || this.getConnectedWs().length === 0) return;
    if (!delta) {
      const msg = this.snapshotMessage();
      this.markSeen(msg.id);
      this.broadcastToPeers(msg);
      return;
    }
    this.sendDelta(delta, null);
  }

  /** معرّفات الأقران المتصلين الآن. */
  connectedPeerIds() {
    const ids = [];
    for (const [pid, ws] of this.syncPeers) if (ws.authenticated) ids.push(pid);
    return ids;
  }

  /**
   * إرسال لقطة جزئية لكل الأقران (عدا exceptWs). الحقل via يحمل من وصلتهم الرسالة مباشرة،
   * فلا يعيد أحد إرسالها لهم: في شبكة كاملة لا إعادة بث إطلاقاً (N-1 إطار لكل تغيير بدل N²).
   */
  sendDelta(delta, exceptWs, extraVia = [], skip = null) {
    const targets = this.getConnectedWs().filter((ws) => ws !== exceptWs && !(skip && skip.has(ws)));
    if (targets.length === 0) return;
    const msg = {
      type: 'snapshot',
      partial: true,
      id: this.newMsgId(),
      peerId: this.getMachineId(),
      via: [...new Set([this.getMachineId(), ...extraVia, ...targets.map((ws) => ws.peerId)].map(viaTag))],
      data: delta,
    };
    this.markSeen(msg.id);
    for (const ws of targets) this.send(ws, msg);
  }

  /** تمرير رسالة جزئية للأقران الذين لم تصلهم بعد فقط. */
  relayPartial(msg, fromWs) {
    if (!Array.isArray(msg.via)) {
      // قرين من إصدار سابق بلا via: نعيد البث للجميع كما كان
      this.broadcastToPeers(msg, fromWs);
      return;
    }
    // الإصدار السابق يضع المعرّفات كاملة، والحالي وسوماً قصيرة: نقبل الاثنين
    const via = new Set(msg.via.map(String));
    const reached = (pid) => via.has(pid) || via.has(viaTag(pid));
    const targets = this.getConnectedWs().filter((ws) => ws !== fromWs && !reached(ws.peerId));
    if (targets.length === 0) return;
    const fwd = { ...msg, via: [...via, ...[this.getMachineId(), ...targets.map((ws) => ws.peerId)].map(viaTag)] };
    for (const ws of targets) this.send(ws, fwd);
  }

  // ==================== المصافحة بالبصمات ====================

  /**
   * رسالة التعارف. الجهاز أثناء الانضمام لا يعلن قدرة البصمات: يحتاج لقطة المضيف الكاملة ليتبنّاها.
   */
  helloMessage(type) {
    const caps = this.digest && this.joinState !== 'joining' ? [DIGEST_CAP] : [];
    return { type, peerId: this.getMachineId(), name: this.hostName, caps };
  }

  /**
   * أول مزامنة بعد المصافحة. مع قرين يدعم البصمات: بصمة الجذر فقط (أقل من 1KB) بدل القاعدة كاملة،
   * فاتصال جهازين متطابقين لا ينقل أي بيانات. مع قرين قديم أو جهاز ينضم: لقطة كاملة كما كان.
   */
  sendInitialSync(ws) {
    if (this.joinState === 'joining') return;
    if (this.digest && Array.isArray(ws.caps) && ws.caps.includes(DIGEST_CAP)) {
      // mutual: القرين يرسل بصمته أيضاً، فلا حاجة لأن يطلب كل طرف دلاء الآخر مرتين
      this.send(ws, { type: 'digest', mutual: true, root: this.digest.root() });
    } else {
      this.send(ws, this.snapshotMessage());
    }
  }

  /** بصمة القرين: نرسل بصمات الدلاء للمجموعات المختلفة فقط. */
  handleDigest(ws, msg) {
    if (!ws.authenticated || !this.digest || this.joinState === 'joining') return;
    if (!msg.root || typeof msg.root !== 'object') return;
    try {
      const names = this.digest.differingCollections(msg.root);
      if (names.length === 0) return;
      // بصمة من طرف واحد (مراجعة): نطلب منه أيضاً دلاءه ليصلنا ما ينقصنا
      this.send(ws, { type: 'digest-buckets', reply: !msg.mutual, colls: this.digest.buckets(names) });
    } catch (err) {
      this.reportError('digest-failed', err);
    }
  }

  /** دلاء القرين: نرسل صفوفنا في الدلاء المختلفة. الطرفان يفعلان ذلك فيصل لكل منهما ما ينقصه. */
  handleDigestBuckets(ws, msg) {
    if (!ws.authenticated || !this.digest || this.joinState === 'joining') return;
    if (!msg.colls || typeof msg.colls !== 'object') return;
    try {
      if (msg.reply) {
        const names = Object.keys(msg.colls);
        this.send(ws, { type: 'digest-buckets', reply: false, colls: this.digest.buckets(names) });
      }
      // نرسل مفاتيح مختصرة لصفوفنا في الدلاء المختلفة؛ القرين يرد بما ينقصنا فقط
      const keys = this.digest.keysForPeerBuckets(msg.colls);
      if (keys) this.send(ws, { type: 'digest-keys', keys });
    } catch (err) {
      this.reportError('digest-failed', err);
    }
  }

  /** مفاتيح القرين: نرسل صفوفنا التي لا يملكها بنفس المحتوى. */
  handleDigestKeys(ws, msg) {
    if (!ws.authenticated || !this.digest || this.joinState === 'joining') return;
    if (!msg.keys || typeof msg.keys !== 'object') return;
    try {
      const data = this.digest.rowsForPeerKeys(msg.keys);
      if (!data) return;
      this.send(ws, {
        type: 'snapshot',
        partial: true,
        handshake: true,
        id: this.newMsgId(),
        peerId: this.getMachineId(),
        via: [viaTag(this.getMachineId())],
        data,
      });
    } catch (err) {
      this.reportError('digest-failed', err);
    }
  }

  /** الأقران الذين يدعمون البصمات. */
  digestPeers() {
    return this.getConnectedWs().filter((ws) => Array.isArray(ws.caps) && ws.caps.includes(DIGEST_CAP));
  }

  /**
   * بعد تعلّم بيانات من مصافحة: بصمة لكل الأقران بعد مهلة قصيرة (مرة واحدة لكل دفعة).
   * من وصلته البيانات مباشرة تتطابق بصمته فلا يُنقل شيء؛ من لم تصله (شبكة جزئية) يطلب الناقص فقط.
   * سابقاً كان كل جهاز يعيد إرسال الصفوف لكل أقرانه: مع 100 جهاز = 800MB عند التشغيل.
   */
  scheduleDigestRecheck() {
    if (!this.digest) return;
    const now = Date.now();
    if (!this.recheckSince) this.recheckSince = now;
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    const wait = Math.min(RECHECK_QUIET_MS * (1 + Math.random() * 0.5), Math.max(0, this.recheckSince + RECHECK_MAX_MS - now));
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = null;
      this.recheckSince = 0;
      if (!this.key || this.joinState === 'joining') return;
      const root = this.digest.root();
      for (const ws of this.digestPeers()) this.send(ws, { type: 'digest', root });
    }, wait);
    if (this.recheckTimer.unref) this.recheckTimer.unref();
  }

  /** تمرير ما تعلّمناه من لقطة/مصافحة قرين: الأقران القدامى يستلمون الفرق، والجدد بصمة لاحقاً. */
  propagateLearned(delta, fromWs, via) {
    const legacy = this.getConnectedWs().filter((ws) => ws !== fromWs && !(Array.isArray(ws.caps) && ws.caps.includes(DIGEST_CAP)));
    if (legacy.length) {
      const skip = new Set(this.getConnectedWs().filter((ws) => !legacy.includes(ws)));
      this.sendDelta(delta, null, [fromWs && fromWs.peerId, ...via].filter(Boolean), skip);
    }
    if (this.digestPeers().some((ws) => ws !== fromWs)) this.scheduleDigestRecheck();
  }

  startAntiEntropy() {
    if (this.antiEntropyTimer || !this.digest) return;
    const tick = () => {
      this.antiEntropyTimer = setTimeout(() => {
        const peers = this.digestPeers();
        if (this.key && this.joinState !== 'joining' && peers.length) {
          const ws = peers[Math.floor(Math.random() * peers.length)];
          this.send(ws, { type: 'digest', root: this.digest.root() });
        }
        tick();
      }, this.antiEntropyMs * (0.75 + Math.random() * 0.5));
      if (this.antiEntropyTimer.unref) this.antiEntropyTimer.unref();
    };
    tick();
  }

  // ==================== تطبيق اللقطات ====================

  /** @returns {{ ok: boolean, delta: object|null }} delta = ما تغيّر محلياً بسبب هذه اللقطة */
  applySnapshot(snap) {
    if (!snap || typeof snap !== 'object') return { ok: false, delta: null };
    try {
      let delta = null;
      if (this.joinState === 'joining') {
        this.adoptSnapshot(snap);
        this.notifyWindowsOfDataChange();
      } else if (this.mergeSnapshotWithDelta) {
        const r = this.mergeSnapshotWithDelta(snap);
        if (r.changes > 0) this.notifyWindowsOfDataChange();
        delta = r.delta;
      } else if (this.mergeSnapshot(snap) > 0) {
        this.notifyWindowsOfDataChange();
      }
      if (this.syncStatus.lastError) this.setSyncStatus({ lastError: null });
      this.followSavedCode();
      return { ok: true, delta };
    } catch (err) {
      this.reportError('snapshot-apply-failed', err);
      return { ok: false, delta: null };
    }
  }

  /** إن تغيّر رمز المزامنة في الإعدادات عبر المزامنة (تدوير الرمز من المدير) ننتقل إليه بعد إنهاء الرسالة الحالية. */
  followSavedCode() {
    if (!this.resolveCode || this.joinState === 'joining') return;
    const code = String(this.resolveCode() || '').toUpperCase();
    if (code && code !== this.syncCode) setTimeout(() => this.setCode(code), 0);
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
    ws.caps = Array.isArray(msg.caps) ? msg.caps.map(String) : [];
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
        this.send(ws, this.helloMessage('hello-ack'));
        this.sendInitialSync(ws);
        return;
      case 'hello-ack':
        if (!this.registerPeer(ws, msg)) return;
        this.sendInitialSync(ws);
        return;
      case 'digest':
        this.handleDigest(ws, msg);
        return;
      case 'digest-buckets':
        this.handleDigestBuckets(ws, msg);
        return;
      case 'digest-keys':
        this.handleDigestKeys(ws, msg);
        return;
      case 'snapshot': {
        if (!ws.authenticated) return;
        if (!msg.id || this.seenSyncIds.has(msg.id)) return;
        // أثناء الانضمام لا نتبنّى إلا لقطة كاملة (التبنّي يمسح بيانات الجهاز)
        if (msg.partial && this.joinState === 'joining') return;
        this.markSeen(msg.id);
        const wasJoining = this.joinState === 'joining';
        const { ok, delta } = this.applySnapshot(msg.data);
        if (wasJoining) {
          this.completeJoin(ok);
          return;
        }
        if (msg.partial && !msg.handshake) {
          this.relayPartial(msg, ws);
        } else if (delta) {
          // لقطة المصافحة الكاملة لا يُعاد بثها (كانت تولّد عدد الأجهزة² إطاراً بحجم القاعدة كاملة).
          // نمرّر للأقران الآخرين ما كان جديداً علينا فقط.
          this.propagateLearned(delta, ws, Array.isArray(msg.via) ? msg.via : []);
        } else if (!this.mergeSnapshotWithDelta) {
          this.broadcastToPeers(msg, ws);
        }
        return;
      }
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
    const handshake = setTimeout(() => {
      if (!ws.authenticated) {
        try {
          ws.terminate();
        } catch {}
      }
    }, HANDSHAKE_TIMEOUT_MS);
    if (handshake.unref) handshake.unref();
    ws.on('close', () => clearTimeout(handshake));
    ws.on('message', (raw) => this.handleIncomingMessage(ws, raw));
    ws.on('close', () => this.removePeer(ws));
    ws.on('error', () => this.removePeer(ws));
  }

  startSyncServer() {
    if (this.syncServer) return;
    try {
      this.syncServer = new WebSocket.Server({ port: this.tcpPort, maxPayload: MESSAGE_MAX_BYTES });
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
            name: this.hostName,
            tcpPort: this.tcpPort,
          }));
          this.udpSocket.send(reply, rinfo.port, rinfo.address);
        } else if (msg.type === 'officecash-found') {
          this.connectToPeer(rinfo.address, String(msg.peerId || ''), String(msg.name || ''), Number(msg.tcpPort) || this.tcpPort);
        }
      });
      this.udpSocket.on('error', (err) => this.setSyncStatus({ serverError: String((err && err.message) || err) }));
      this.udpSocket.bind(this.udpPort, () => this.udpSocket.setBroadcast(true));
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
      name: this.hostName,
      tcpPort: this.tcpPort,
    }));
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      for (const iface of ifaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          this.udpSocket.send(data, this.udpPort, broadcastAddress(iface.address, iface.netmask));
        }
      }
    }
    this.udpSocket.send(data, this.udpPort, '127.0.0.1');
  }

  startDiscoveryLoop() {
    this.stopDiscoveryLoop();
    this.broadcastHello();
    // فاصل متغير قليلاً (4–6 ثوانٍ) حتى لا تتزامن نداءات أجهزة شُغّلت معاً
    const tick = () => {
      this.discoveryTimer = setTimeout(() => {
        this.broadcastHello();
        tick();
      }, DISCOVERY_INTERVAL_MS * (0.8 + Math.random() * 0.4));
    };
    tick();
  }

  stopDiscoveryLoop() {
    if (this.discoveryTimer) {
      clearTimeout(this.discoveryTimer);
      this.discoveryTimer = null;
    }
  }

  // قاعدة المصافحة: الجهة ذات المعرّف الأصغر تبادر بالاتصال لمنع الازدواجية
  connectToPeer(addr, peerId, peerName, tcpPort) {
    if (!this.key) return;
    if (!peerId || peerId === this.getMachineId()) return;
    if (this.syncPeers.has(peerId) || this.outgoingSockets.has(peerId)) return;
    if (this.getMachineId() >= peerId) return;
    if (this.connectJitterMs > 0) {
      if (this.pendingConnects.has(peerId)) return;
      const timer = setTimeout(() => {
        this.pendingConnects.delete(peerId);
        this.openPeerSocket(addr, peerId, peerName, tcpPort);
      }, Math.floor(Math.random() * this.connectJitterMs));
      if (timer.unref) timer.unref();
      this.pendingConnects.set(peerId, timer);
      return;
    }
    this.openPeerSocket(addr, peerId, peerName, tcpPort);
  }

  openPeerSocket(addr, peerId, peerName, tcpPort) {
    if (!this.key) return;
    if (this.syncPeers.has(peerId) || this.outgoingSockets.has(peerId)) return;
    try {
      const ws = new WebSocket(`ws://${addr}:${tcpPort || this.tcpPort}`, { maxPayload: MESSAGE_MAX_BYTES });
      ws.peerName = peerName || peerId;
      ws._outgoingKey = peerId;
      this.outgoingSockets.set(peerId, ws);
      ws.on('open', () => this.send(ws, this.helloMessage('hello')));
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
    for (const timer of this.pendingConnects.values()) clearTimeout(timer);
    this.pendingConnects.clear();
    this.syncPeers.clear();
    this.outgoingSockets.clear();
    this.setSyncStatus({});
  }

  // ==================== Ping / Pong ====================

  startPingLoop() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.startAntiEntropy();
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

  /** إيقاف كامل: المؤقتات والاتصالات والخادم ومقبس الاكتشاف (عند الإغلاق وفي الاختبارات). */
  stop() {
    this.stopDiscoveryLoop();
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.recheckTimer = null;
    if (this.antiEntropyTimer) clearTimeout(this.antiEntropyTimer);
    this.antiEntropyTimer = null;
    if (this.joinTimer) clearTimeout(this.joinTimer);
    this.joinTimer = null;
    this.closeAllPeers();
    return new Promise((resolve) => {
      const done = () => resolve();
      if (this.udpSocket) {
        try {
          this.udpSocket.close();
        } catch {}
        this.udpSocket = null;
      }
      if (this.syncServer) {
        for (const client of this.syncServer.clients) {
          try {
            client.terminate();
          } catch {}
        }
        this.syncServer.close(done);
        this.syncServer = null;
      } else done();
    });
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

module.exports = { broadcastAddress, viaTag, SyncEngine, PROTOCOL_VERSION, SYNC_TCP_PORT, SYNC_UDP_PORT, seal, open, deriveKey, roomIdFor };
