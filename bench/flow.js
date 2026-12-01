// Cùng một kịch bản e2e, dùng cho mọi chế độ trình duyệt
export async function runFlow(page, base) {
  await page.goto(base);
  await page.fill('#user', 'agent'); await page.fill('#pass', 'secret');
  await page.click('#login');
  await page.locator('#list li').nth(299).waitFor();
  for (let i = 0; i < 3; i++) { await page.fill('#new', 'todo ' + i); await page.press('#new', 'Enter'); await page.locator('#list li').nth(300 + i).waitFor(); }
  await page.locator('#list li input').first().check();
  await page.locator('#list li.done').first().waitFor();
  const c = await page.textContent('#counter');
  if (c !== '1/303') throw new Error('bad counter ' + c);
}
