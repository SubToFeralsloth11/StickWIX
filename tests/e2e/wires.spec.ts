import { expect, test, type Page } from '@playwright/test';
import { newGame, openSection } from './helpers';

type Prog = { name: string; nodes: { id: string; type: string; x: number; y: number }[]; links: { from: string; out: string; to: string; in: string }[] };
/** Wire programs of the first scene (the board opens on the scene being edited). */
const programs = (page: Page) =>
  page.evaluate(() => (window as unknown as { __stickwixEditor: { getState(): { project: { scenes: { graphs: Prog[] }[] } } } }).__stickwixEditor.getState().project.scenes[0]!.graphs);

async function addFromMenu(page: Page, tone: 'when' | 'check' | 'do', search: string) {
  await page.getByTestId(`wire-add-${tone}`).click();
  await page.getByLabel('Search').fill(search);
  await page.getByLabel('Search').press('Enter');
}

/** Drags from one port dot to another. */
async function drag(page: Page, from: string, to: string) {
  const a = (await page.locator(`[data-port="${from}"]`).boundingBox())!;
  const b = (await page.locator(`[data-port="${to}"]`).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await page.mouse.up();
}

test('wire code: build a program from boxes and wires, and the example runs', async ({ page }) => {
  await newGame(page, 'blank');
  await openSection(page, 'rules');
  await page.getByTestId('open-wire-code').click();
  await expect(page.getByTestId('wire-board')).toBeVisible();

  // Example program: every box filled in, wired, one output feeding two boxes.
  await page.getByTestId('wire-example').click();
  await expect(page.getByTestId('wire-box')).toHaveCount(11);
  await expect(page.locator('.wb-wire')).toHaveCount(8);
  await expect(page.locator('.wbox.incomplete, .wbox.broken')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/wires-example.png' });

  // A new program: When → (auto-wired) Do, then a second Do wired by dragging.
  await page.getByTestId('new-wire-program').click();
  await addFromMenu(page, 'when', 'scene starts');
  await addFromMenu(page, 'do', 'shake');
  let [, prog] = await programs(page);
  expect(prog!.nodes.map((n) => n.type)).toEqual(['when', 'do']);
  expect(prog!.links).toHaveLength(1);

  await page.locator('.wb-canvas').click({ position: { x: 20, y: 20 } }); // deselect
  await addFromMenu(page, 'do', 'flash the screen');
  [, prog] = await programs(page);
  const [when, , flash] = prog!.nodes;
  await drag(page, `${when!.id}|out|next`, `${flash!.id}|in|in`);
  [, prog] = await programs(page);
  expect(prog!.links.filter((l) => l.from === when!.id).map((l) => l.to)).toContain(flash!.id);

  // Drag a box by its body; it moves in the document.
  const box = page.locator(`[data-box="do"]`).last();
  const before = flash!;
  const bb = (await box.boundingBox())!;
  await page.mouse.move(bb.x + 60, bb.y + 8);
  await page.mouse.down();
  await page.mouse.move(bb.x + 160, bb.y + 108, { steps: 5 });
  await page.mouse.up();
  [, prog] = await programs(page);
  expect(prog!.nodes.find((n) => n.id === before.id)!.y).toBeGreaterThan(before.y + 50);

  // Cut a wire: click it, Delete.
  await page.locator('.wb-wire .wb-hit').last().dispatchEvent('pointerdown');
  await page.getByRole('button', { name: '✕ Cut wire' }).click();
  [, prog] = await programs(page);
  expect(prog!.links).toHaveLength(1);
  await page.screenshot({ path: 'test-results/wires-built.png' });

  await page.getByRole('button', { name: 'Close wire code' }).click();
  await expect(page.getByTestId('open-owner-wires').first()).toBeVisible();
});

test('wire code: every kind of box can be added and shows its controls', async ({ page }) => {
  await newGame(page, 'blank');
  await openSection(page, 'rules');
  await page.getByTestId('open-wire-code').click();
  await page.getByTestId('new-wire-program').click();
  await addFromMenu(page, 'when', 'scene starts');
  for (const k of ['forEach', 'pick', 'while', 'switch', 'frame', 'relay', 'stop', 'func', 'call', 'repeat', 'random', 'gate', 'counter'])
    await page.getByTestId(`wire-add-${k}`).click();
  await expect(page.getByTestId('wire-box')).toHaveCount(14);
  const [prog] = await programs(page);
  // Each added box was wired after the previous one.
  expect(prog!.links).toHaveLength(12);
  await page.getByRole('button', { name: 'Fit' }).click();
  await page.screenshot({ path: 'test-results/wires-all-boxes.png' });
  // A switch case can be added and the outputs follow.
  await page.locator('[data-box="switch"]').getByRole('button', { name: 'Add a case' }).click();
  await expect(page.locator('[data-box="switch"] .wbox-dot.out')).toHaveCount(5);
});
