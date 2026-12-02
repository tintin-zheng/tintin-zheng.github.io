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

async function checkSmoothTransfer(page, label) {
  const motion = await page.evaluate(async () => {
    const image = document.querySelector('.film-storage__flight');
    const animation = image.getAnimations()[0];
    const keyframes = animation.effect.getKeyframes();
    const matrix = transform => {
      const m = new DOMMatrix(transform);
      return { x: m.e, y: m.f, scale: m.a, rotation: Math.abs(m.b) + Math.abs(m.c) };
    };
    const start = matrix(keyframes[0].transform);
    const end = matrix(keyframes.at(-1).transform);
    const samples = [];
    while (image.isConnected && animation.playState !== 'finished') {
      samples.push(matrix(getComputedStyle(image).transform));
      await new Promise(requestAnimationFrame);
    }
    return { start, end, samples };
  });
  assert(motion.samples.length > 2, `Transfer has observable smooth motion: ${label}`);
  for (const sample of motion.samples) {
    for (const key of ['x', 'y', 'scale']) {
      assert(sample[key] >= Math.min(motion.start[key], motion.end[key]) - 0.5 && sample[key] <= Math.max(motion.start[key], motion.end[key]) + 0.5, `No anticipatory lift or overshoot in ${key}: ${label}`);
    }
    assert(sample.rotation < 0.001, `No cartridge tilt: ${label}`);
  }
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
        assert.equal(await page.locator('.film-storage__cabinet > img').count(), 0, 'Cabinet is drawn by code, not a fixed image');
        assert.equal(await page.locator('.film-storage__hinge').count(), 0, 'No outer cabinet hinges');
        assert.equal(await page.locator('.film-storage__cabinet').evaluate(el => getComputedStyle(el, '::after').content), 'none', 'Cabinet has no angled side panel');
        assert.equal(await page.locator('.film-storage__door').count(), 4, 'Every cubby has its own glass door');
        assert.equal(await page.locator('[data-pick][aria-expanded="true"]').count(), 0, 'All doors start closed');
        assert.equal(await page.locator('.film-storage__grid').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length), 2, 'Cabinet retains two columns at every viewport');
        const seatedRolls = await page.locator('.film-storage__slot-media').evaluateAll(elements => elements.map(media => {
          const image = media.querySelector('img').getBoundingClientRect();
          return { imageHeight: image.height, availableHeight: media.getBoundingClientRect().height, ratio: image.width / image.height };
        }));
        assert(seatedRolls.every(roll => roll.imageHeight <= roll.availableHeight + 1 && Math.abs(roll.ratio - 2 / 3) < 0.01), 'Cartridges stay inside their cubbies and retain their proportions');
        assert.equal(await page.locator('.film-roll:visible').count(), 0, 'All rolls initially stored');
        assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.offsetHeight), 0, 'No empty display space while stored');
        if (process.env.FILM_SCREENSHOT_DIR && count === 12) {
          await page.locator('.film-collection').screenshot({ path: path.join(process.env.FILM_SCREENSHOT_DIR, `film-box-${width}.png`), style: '.header, .cd-player { visibility: hidden !important; }' });
        }
        for (const id of rollIds) {
          const label = `${id}, viewport ${width}, Gold frames ${count}, reduced ${reduced}`;
          const previousIds = rollIds.slice(0, rollIds.indexOf(id));
          const previousStates = await Promise.all(previousIds.map(previousId => state(page, previousId)));
          await page.locator(`[data-pick="${id}"]`).click();
          if (!reduced) {
            assert.equal(await page.locator(`[data-pick="${id}"]`).getAttribute('aria-expanded'), 'true', `This cubby door opens: ${label}`);
            assert.equal(await page.locator('.film-storage__slot.is-door-open').count(), 1, `Only the current door opens: ${label}`);
            assert.equal(await page.locator('.film-storage__flight').count(), 0, `Door opens before cartridge moves: ${label}`);
            await page.waitForSelector('.film-storage__flight', { state: 'attached' });
            assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.inert), true, `Display inert during transfer: ${label}`);
            // Repeated selection during the slow flight must not duplicate rolls.
            await page.evaluate(() => document.querySelector('[data-pick="5219"]').click());
            if (id === '5219') await checkSmoothTransfer(page, `take-out, ${label}`);
          }
          await waitForStorage(page);
          assert.equal(await page.locator('[data-pick][aria-expanded="true"]').count(), 0, `Door closes after take-out: ${label}`);
          assert.equal(await page.locator('.film-storage__slot.is-door-open').count(), 0, `No empty cubby left open: ${label}`);
          assert.equal(await page.locator('#film-list').getAttribute('data-selected'), id, `Selected stock: ${label}`);
          assert.equal(await page.locator('.film-roll:visible').count(), previousIds.length + 1, `Previously taken rolls stay outside: ${label}`);
          const visibleOrder = await page.locator('.film-roll:visible').evaluateAll(rolls => rolls.map(roll => roll.dataset.roll));
          assert.deepEqual(visibleOrder, [...previousIds, id], `Rolls follow take-out order: ${label}`);
          for (let index = 0; index < previousIds.length; index++) {
            const current = await state(page, previousIds[index]);
            assert.equal(current.open, previousStates[index].open, `Taking another roll keeps previous film open: ${label}`);
            assert(Math.abs(current.scroll - previousStates[index].scroll) < 1, `Taking another roll preserves previous scroll: ${label}`);
          }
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
        const untouched = await state(page, '5219');
        await page.locator('[data-return="gold-200"]').click();
        if (!reduced) {
          await page.waitForFunction(() => document.querySelector('[data-pick="gold-200"]').getAttribute('aria-expanded') === 'true');
          assert.equal(await page.locator('.film-storage__flight').count(), 0, 'Return door opens before cartridge moves');
          assert.equal(await page.locator('.film-storage__slot.is-door-open').count(), 1, 'Return opens only its own door');
          await page.waitForSelector('.film-storage__flight', { state: 'attached' });
          assert.equal(await page.locator('[data-pick="gold-200"]').getAttribute('aria-expanded'), 'true', 'Return door stays open while cartridge moves');
          await checkSmoothTransfer(page, `return, viewport ${width}, Gold frames ${count}`);
        }
        await waitForStorage(page);
        assert.equal(await page.locator('.film-roll:visible').count(), 3, 'Returning one roll leaves the other three out');
        assert.equal(await page.locator('[data-pick="gold-200"]').getAttribute('aria-expanded'), 'false', 'Returned roll closes only its glass door');
        assert.equal(await page.locator('.film-storage__slot.is-door-open').count(), 0, 'All other doors remain closed');
        assert.equal((await state(page, '5219')).open, untouched.open, 'Returning another roll keeps this film open');
        assert(Math.abs((await state(page, '5219')).scroll - untouched.scroll) < 1, 'Returning another roll preserves browsing');
        for (const id of rollIds.filter(id => id !== 'gold-200')) {
          await page.locator(`[data-return="${id}"]`).click();
          await waitForStorage(page);
        }
        assert.equal(await page.locator('#film-list').getAttribute('data-selected'), '', 'Put away clears selection');
        assert.equal(await page.locator('.film-roll:visible').count(), 0, 'Put away hides the display');
        assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.offsetHeight), 0, 'Put away recovers space');
        assert.equal(await page.locator('[data-pick][aria-pressed="true"]').count(), 0, 'All compartments occupied again');
        assert.equal(await page.locator('[data-pick][aria-expanded="true"]').count(), 0, 'All glass doors closed after returns');
        // Keyboard selection and a language change during flight must leave a usable display.
        await page.locator('[data-pick="5219"]').focus();
        await page.keyboard.press('Enter');
        await page.evaluate(() => setLang('zh'));
        await waitForStorage(page);
        assert.equal(await page.locator('#film-list').getAttribute('data-selected'), '5219', 'Selection survives language re-render');
        assert.equal(await page.locator('.film-storage__flight').count(), 0, 'Re-render removes moving sprite');
        assert.equal(await page.locator('.film-storage__stage').evaluate(stage => stage.inert), false, 'Re-render unlocks the display');
        assert.equal(await page.locator('#film-list').getAttribute('aria-busy'), 'false', 'Re-render clears accessible busy state');
        assert.equal(await page.locator('.film-storage__slot.is-door-open').count(), 0, 'Re-render restores doors closed even with rolls outside');
        assert.equal(await page.locator('.film-storage__label').first().textContent(), '柯达 5219', 'Storage labels translate');
        await page.locator('[data-pick="gold-200"]').click();
        await waitForStorage(page);
        await page.locator('[data-roll="5219"] .film-roll__canister').click();
        await page.waitForTimeout(reduced ? 100 : 1050);
        await page.evaluate(() => setLang('en'));
        assert.equal(await page.locator('.film-roll:visible').count(), 2, 'Language change preserves multiple out rolls');
        assert.equal((await state(page, '5219')).open, true, 'Language change preserves independent open state');
        if (width === 1440 && count === 12) {
          // Extra stocks grow the same cabinet, leaving the frame and old cells intact.
          let previousHeight = await page.locator('.film-storage__cabinet').evaluate(el => el.offsetHeight);
          for (const stockCount of [5, 9, 17]) {
            await page.evaluate(stockCount => {
              while (FILM_ROLLS.length < stockCount) {
                const index = FILM_ROLLS.length;
                FILM_ROLLS.push({ ...FILM_ROLLS[3], id: `test-extra-${index}`, name: { zh: `测试胶卷 ${index}`, en: `Test roll ${index}` } });
              }
              renderFilmRolls();
            }, stockCount);
            assert.equal(await page.locator('.film-storage__cabinet').count(), 1, 'Extra stocks stay in the same cabinet');
            assert.equal(await page.locator('.film-storage__slot').count(), stockCount, 'Only real stocks have interactive slots');
            assert.equal(await page.locator('.film-storage__empty').count(), 1, 'Odd stock count leaves one empty cubby');
            assert.equal(await page.locator('.film-storage__door').count(), stockCount + 1, 'New cubbies and empty cubby have glass doors');
            const layout = await page.locator('.film-storage__grid').evaluate(el => ({ height: el.offsetHeight, rows: getComputedStyle(el).gridTemplateRows.split(' ').length }));
            assert.equal(layout.rows, Math.ceil(stockCount / 2), 'Each pair of stocks adds one shelf');
            assert(layout.height > previousHeight, 'Cabinet height grows with its rows');
            previousHeight = layout.height;
          }
          await page.locator('[data-pick="test-extra-16"]').click();
          await waitForStorage(page);
          assert.equal(await page.locator('#film-list').getAttribute('data-selected'), 'test-extra-16', 'Extra stock uses shared transfer interaction');
        }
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
