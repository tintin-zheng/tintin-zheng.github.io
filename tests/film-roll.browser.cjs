// Development-only regression checks. No production files are modified.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.FILM_PLAYWRIGHT_MODULE || 'playwright');

const indexUrl = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const rollIds = ['5219', 'gold-200', 'colorplus-200', 'ultramax-400'];
const scenarios = [
  { width: 1440, count: 12 },
  { width: 390, count: 12 },
  { width: 1920, count: 30 },
  { width: 1440, count: 3 },
  { width: 390, count: 30, reduced: true }
];

async function waitForStorage(page) {
  await page.waitForFunction(() => document.getElementById('film-list').dataset.busy === 'false', null, { timeout: 8000 });
}

async function state(page, id) {
  return page.evaluate(id => {
    const roll = document.querySelector(`[data-roll="${id}"]`);
    const clip = roll.querySelector('.film-roll__clip');
    const strip = roll.querySelector('.film-strip');
    return {
      width: clip.clientWidth,
      stock: strip.offsetWidth,
      scroll: clip.scrollLeft,
      leader: strip.getBoundingClientRect().right - clip.getBoundingClientRect().left,
      pull: parseFloat(strip.style.getPropertyValue('--film-pull')) || 0,
      endPull: parseFloat(strip.style.getPropertyValue('--film-end-pull')) || 0,
      open: roll.classList.contains('is-open'),
      expanded: roll.querySelector('button').getAttribute('aria-expanded'),
      inert: roll.querySelector('.film-roll__drawer').inert
    };
  }, id);
}

async function sampleMotion(page, id, reduced, closing) {
  return page.evaluate(async ({ id, reduced, closing }) => {
    const roll = document.querySelector(`[data-roll="${id}"]`);
    const clip = roll.querySelector('.film-roll__clip');
    const strip = roll.querySelector('.film-strip');
    const from = clip.scrollLeft;
    const initialWidth = clip.clientWidth;
    const stock = strip.offsetWidth;
    const top = strip.getBoundingClientRect().top;
    const samples = [];
    if (closing) roll.querySelector('button').click();
    const start = performance.now();
    await new Promise(resolve => {
      function frame(now) {
        const width = clip.clientWidth;
        const max = Math.max(0, stock - width);
        const leader = strip.getBoundingClientRect().right - clip.getBoundingClientRect().left;
        samples.push({
          width,
          error: closing
            ? Math.abs(clip.scrollLeft - Math.min(max, from + Math.max(0, initialWidth - width)))
            : Math.abs(leader - Math.min(stock, width)),
          verticalShift: strip.getBoundingClientRect().top - top
        });
        if (now - start < (reduced ? 100 : 1050)) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
    return samples;
  }, { id, reduced, closing });
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.FILM_BROWSER_EXECUTABLE ? { executablePath: process.env.FILM_BROWSER_EXECUTABLE } : {})
  });
  try {
    for (const { width, count, reduced = false } of scenarios) {
      const page = await browser.newPage({
        viewport: { width, height: 1100 },
        reducedMotion: reduced ? 'reduce' : 'no-preference'
      });
      try {
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        // External icon/font services are not needed for film checks.
        await page.route('**/*', route => route.request().url().startsWith('file:') ? route.continue() : route.abort());
        await page.goto(indexUrl);
        const shippedRolls = await page.evaluate(() => FILM_ROLLS.map(({ id, photos }) => ({ id, count: photos.length })));
        assert.deepEqual(shippedRolls.map(roll => roll.id), rollIds, 'All four film stocks are listed');
        assert(shippedRolls.slice(2).every(roll => roll.count === 0), 'New film stocks start with unexposed frames');
        await page.evaluate(count => {
          const originals = FILM_ROLLS[1].photos;
          FILM_ROLLS[1].photos = Array.from({ length: count }, (_, i) => originals[i % originals.length]);
          // Exercise new stocks as shipped (empty), then with short/long photo lists.
          for (const roll of FILM_ROLLS.slice(2)) {
            roll.photos = count === 12 ? [] : Array.from({ length: count }, (_, i) => originals[i % originals.length]);
          }
          renderFilmRolls();
        }, count);
        assert.equal(await page.locator('.film-storage__slot').count(), 4, 'One compartment per roll');
        assert.equal(await page.locator('.film-roll:visible').count(), 0, 'All rolls initially stored');
        assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.offsetHeight), 0, 'No empty display space while stored');
        if (process.env.FILM_SCREENSHOT_DIR && count === 12) {
          await page.locator('.film-collection').screenshot({ path: path.join(process.env.FILM_SCREENSHOT_DIR, `film-box-${width}.png`), style: '.header, .cd-player { visibility: hidden !important; }' });
        }
        for (const id of rollIds) {
          const label = `${id}, viewport ${width}, Gold frames ${count}, reduced ${reduced}`;
          await page.locator(`[data-pick="${id}"]`).click();
          if (!reduced) {
            await page.waitForSelector('.film-storage__flight', { state: 'attached' });
            assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.inert), true, `Display inert during transfer: ${label}`);
            // Repeated selection during the slow flight must not duplicate rolls.
            await page.evaluate(() => document.querySelector('[data-pick="5219"]').click());
          }
          await waitForStorage(page);
          assert.equal(await page.locator('#film-list').getAttribute('data-selected'), id, `Selected stock: ${label}`);
          assert.equal(await page.locator('.film-roll:visible').count(), 1, `Only one roll outside the box: ${label}`);
          assert.equal(await page.locator('.film-storage__flight').count(), 0, `Flight cleaned up: ${label}`);
          assert.equal((await state(page, id)).open, false, `Taking out must not unroll: ${label}`);
          const button = page.locator(`[data-roll="${id}"] .film-roll__canister`);
          await button.click();
          await button.locator('img').evaluate(image => image.decode());
          const sprite = await button.locator('img').evaluate(image => ({ width: image.naturalWidth, height: image.naturalHeight }));
          assert.deepEqual(sprite, { width: 1024, height: 1536 }, `Consistent sprite canvas: ${label}`);
          const opening = await sampleMotion(page, id, reduced, false);
          assert(Math.max(...opening.map(frame => frame.error)) < 1.5, `Opening leader alignment: ${label}`);
          const opened = await state(page, id);
          assert(opened.width <= opened.stock + 1, `No blank drawer length: ${label}`);
          assert(opened.open && opened.expanded === 'true' && !opened.inert, `Open state: ${label}`);

          await page.locator(`[data-roll="${id}"] .film-roll__clip`).hover();
          await page.mouse.wheel(-180, 0);
          await page.waitForTimeout(250);
          const browsed = await state(page, id);
          if (opened.scroll > 0) assert(browsed.scroll < opened.scroll, `Browsing must not stay locked: ${label}`);
          await page.mouse.wheel(-5000, 0);
          await page.waitForTimeout(300);
          const leftBounced = await state(page, id);
          assert(leftBounced.scroll === 0 && leftBounced.pull < 0.01 && leftBounced.endPull < 0.01, `Left rebound settles: ${label}`);
          await page.mouse.wheel(5000, 0);
          await page.waitForTimeout(300);
          const bounced = await state(page, id);
          assert(bounced.pull < 0.01 && bounced.endPull < 0.01, `Right rebound settles: ${label}`);

          await page.evaluate(id => {
            const clip = document.querySelector(`[data-roll="${id}"] .film-roll__clip`);
            clip.scrollLeft *= 0.3;
          }, id);
          await page.waitForTimeout(40);
          const closing = await sampleMotion(page, id, reduced, true);
          assert(Math.max(...closing.map(frame => frame.error)) < 1.5, `No jump before retraction: ${label}`);
          assert(Math.max(...closing.map(frame => Math.abs(frame.verticalShift))) < 1, `No vertical jump: ${label}`);
          for (let i = 1; i < closing.length; i++) {
            assert(closing[i].width <= closing[i - 1].width, `Continuous retraction: ${label}`);
          }
          const closed = await state(page, id);
          assert(closed.width === 0 && !closed.open && closed.expanded === 'false' && closed.inert, `Closed state: ${label}`);

          // Verify final state after interruption, not every intermediate frame.
          await button.click();
          await page.waitForTimeout(120);
          await button.click();
          await page.waitForTimeout(80);
          await button.click();
          await page.waitForTimeout(reduced ? 100 : 1050);
          const reopened = await state(page, id);
          assert(Math.abs(reopened.leader - Math.min(reopened.stock, reopened.width)) < 1.5, `Rapid toggle final stop: ${label}`);
          assert(reopened.open && reopened.expanded === 'true' && !reopened.inert, `Rapid toggle final state: ${label}`);
        }
        assert.deepEqual(errors, [], 'Browser JavaScript errors');
        if (process.env.FILM_SCREENSHOT_DIR && count === 12) {
          await page.locator('.film-collection').screenshot({ path: path.join(process.env.FILM_SCREENSHOT_DIR, `film-rolls-${width}.png`), style: '.header, .cd-player { visibility: hidden !important; }' });
        }
        await page.locator('.film-storage__return').click();
        await waitForStorage(page);
        assert.equal(await page.locator('#film-list').getAttribute('data-selected'), '', 'Put away clears selection');
        assert.equal(await page.locator('.film-roll:visible').count(), 0, 'Put away hides the display');
        assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.offsetHeight), 0, 'Put away recovers space');
        assert.equal(await page.locator('[data-pick][aria-pressed="true"]').count(), 0, 'All compartments occupied again');
        // Keyboard selection and a language change during flight must leave a usable display.
        await page.locator('[data-pick="5219"]').focus();
        await page.keyboard.press('Enter');
        await page.evaluate(() => setLang('zh'));
        await waitForStorage(page);
        assert.equal(await page.locator('#film-list').getAttribute('data-selected'), '5219', 'Selection survives language re-render');
        assert.equal(await page.locator('.film-storage__flight').count(), 0, 'Re-render removes moving sprite');
        assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.inert), false, 'Re-render unlocks the display');
        assert.equal(await page.locator('#film-list').getAttribute('aria-busy'), 'false', 'Re-render clears accessible busy state');
        assert.equal(await page.locator('.film-storage__label').first().textContent(), '柯达 5219', 'Storage labels translate');
        assert.deepEqual(errors, [], 'No JavaScript errors after storage interactions');
        console.log(`PASS all four stocks, viewport=${width}, Gold frames=${count}, new frames=${count === 12 ? 0 : count}, reduced-motion=${reduced}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
