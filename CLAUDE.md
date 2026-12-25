# OfficeCash

Offline-first office cash desktop app: Electron, React 19, Vite, Tailwind CSS 4, Motion, Lucide. Arabic (RTL) and English (LTR). Architecture: `docs/ARCHITECTURE.md`.

## Working rules

- Reply in Arabic. Keep code, file names and commands in English.
- Work independently. Ask only when a wrong guess would be costly.

## UI work

Before any UI task, read `DESIGN.md`. If it has empty or TODO fields, fill them with me before designing a new screen. Small fixes can go ahead.

1. **Start from human-made design, not from scratch.**
   - Search the shadcn MCP for components and free blocks first.
2. **Never apply a source literally.** Take the logic: section order, hierarchy, user journey, use of space. Change the composition, colors, type, icons and images until the source can't be recognized.
3. **Use 2 or 3 references per project**, one of them from an unrelated field.
4. **Give each project one signature element** taken from the brand's story.
5. **Design right-to-left first.** Use logical properties (`ms-`, `me-`, `start`, `end`), not left and right.
6. **Spend effort where people look:** hero, main card, signature element. Forms, tables and settings use standard components in our identity.
7. **Check the license** before using any block, template or Figma file commercially.

## Existing code

- shadcn is not set up here yet. Adding a block can add dependencies and a `components.json`: tell me which before you install.
- Keep the tokens in `src/index.css`. The `blue` and `slate` scales there are remapped to charcoal, gold and warm grey, so don't let an install overwrite them.
- Work must stay fully offline: no remote fonts, images or scripts.
- Before calling code done, run `npm run lint` and `npm test`.

## Before installing a block

Show me up to 3 options, one line each on why it fits, and wait for my choice.

## Before calling UI work done

- Compare it with its references. If the source is recognizable, change the composition.
- Check it at 375px and 1440px wide, in Arabic.
- Check text contrast, keyboard focus, and the loading, empty and error states.
- Use only colors, fonts and spacing from `DESIGN.md`.
