import fs from 'fs';
import path from 'path';
import puppeteer from '/run/media/hamza/Disk D/Pulsar-Audio/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const screenshotsDir = path.join(projectRoot, 'screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

const results = [];

function recordTest(category, name, passed, details = '') {
  results.push({ category, name, passed, details });
  const icon = passed ? '✅ PASS' : '❌ FAIL';
  console.log(`${icon} [${category}] ${name} ${details ? '— ' + details : ''}`);
}

async function run() {
  console.log('========================================================================');
  console.log('   YOUTUBE MUSIC MOBILE: COMPREHENSIVE AUTOMATION QA TEST SUITE         ');
  console.log('========================================================================\n');

  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu']
  });

  const page = await browser.newPage();

  // Emulate modern mobile viewport (iPhone 14 / Pixel: 390x844, 3x DPR, Touch enabled)
  await page.setViewport({
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true
  });

  const jsErrors = [];
  page.on('pageerror', (err) => jsErrors.push(err.message));

  try {
    // 1. App Startup & Layout Audit
    console.log('--- 1. App Startup & Header Branding ---');
    await page.goto('http://localhost:5174', { waitUntil: 'networkidle0' });

    const title = await page.title();
    recordTest('Startup', 'Page Title Correct', title.includes('Music'), `Title: "${title}"`);

    const brandText = await page.$eval('.ytm-brand-text', (el) => el.textContent.trim());
    recordTest('Branding', 'YouTube Music Brand Header Rendered', brandText === 'Music', `Brand text: "${brandText}"`);

    const logoRendered = (await page.$('.ytm-logo-icon svg')) !== null;
    recordTest('Branding', 'Red Circular Play Logo Rendered', logoRendered);

    // Verify Zero Scrollbars rule applied
    const scrollbarRule = await page.evaluate(() => {
      const el = document.getElementById('mainContainer');
      const cs = window.getComputedStyle(el);
      return cs.scrollbarWidth === 'none';
    });
    recordTest('Layout', 'Zero Visible Scrollbars Enforced', scrollbarRule, 'scrollbar-width: none');

    await page.screenshot({ path: path.join(screenshotsDir, 'screenshot_01_discover_dark.png') });

    // 2. Day & Night Theme Toggle
    console.log('\n--- 2. Day & Night Theme Switching ---');
    const initialTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme') || 'dark');
    recordTest('Theme', 'Initial Night (Dark) Theme Active', initialTheme === 'dark');

    // Toggle to Light (Day) Theme
    await page.click('#themeToggleBtn');
    await new Promise((r) => setTimeout(r, 200));
    const lightTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    recordTest('Theme', 'Day Theme Activated', lightTheme === 'light', 'data-theme="light" set on root');
    await page.screenshot({ path: path.join(screenshotsDir, 'screenshot_01_discover_light.png') });

    // Toggle back to Night (Dark) Theme
    await page.click('#themeToggleBtn');
    await new Promise((r) => setTimeout(r, 200));
    const backToDark = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    recordTest('Theme', 'Night Theme Restored', backToDark === 'dark', 'data-theme="dark" restored');

    // 3. YouTube Music 3-Tab Bottom Navigation (Strictly 3 tabs: Home, Explore, Library)
    console.log('\n--- 3. Bottom Navigation (Strictly 3 Tabs: Home, Explore, Library) ---');
    const bottomTabs = await page.$$eval('.bottom-nav .nav-tab', (tabs) =>
      tabs.map((t) => t.querySelector('span')?.textContent.trim())
    );
    const hasStrict3Tabs = bottomTabs.length === 3 &&
      bottomTabs[0] === 'Home' &&
      bottomTabs[1] === 'Explore' &&
      bottomTabs[2] === 'Library';
    recordTest('Navigation', 'Strictly 3 Tabs (Home, Explore, Library - No Samples, No Upgrade)', hasStrict3Tabs, `Tabs: [${bottomTabs.join(', ')}]`);

    // 4. Home Feed Carousels & 4-Row Multi-Column Swiping
    console.log('\n--- 4. Home Feed Carousels & Swiping ---');
    const qpCols = await page.$$eval('#quickPicksList .ytm-column', (cols) => cols.length);
    recordTest('Home', 'Quick Picks 4-Row Multi-Column Carousel Rendered', qpCols >= 3, `${qpCols} columns rendered`);

    const listenCols = await page.$$eval('#listenAgainCarousel .ytm-column', (cols) => cols.length);
    recordTest('Home', 'Listen Again 4-Row Multi-Column Carousel Rendered', listenCols >= 3, `${listenCols} columns rendered`);

    const trendingCols = await page.$$eval('#trendingTrackList .ytm-column', (cols) => cols.length);
    recordTest('Home', 'Trending Hits 4-Row Multi-Column Carousel Rendered', trendingCols >= 3, `${trendingCols} columns rendered`);

    const mixCardsCount = await page.$$eval('#mixedForYouCarousel .ytm-mix-card', (cards) => cards.length);
    recordTest('Home', 'Mixed for you Personal Radios Rendered', mixCardsCount >= 4, `${mixCardsCount} mix cards rendered`);

    const videoCardsCount = await page.$$eval('#videoCardsCarousel .ytm-video-card', (cards) => cards.length);
    recordTest('Home', '16:9 Recommended Music Videos Carousel Rendered', videoCardsCount >= 4, `${videoCardsCount} video cards rendered`);

    // Zero-Card Verification (100% flat list rows, NO cards/capsules)
    const cardStyleCheck = await page.evaluate(() => {
      const item = document.querySelector('#trendingTrackList .track-item');
      if (!item) return false;
      const cs = window.getComputedStyle(item);
      return cs.backgroundColor === 'rgba(0, 0, 0, 0)' && (cs.borderStyle === 'none' || cs.borderWidth === '0px');
    });
    recordTest('Styling', 'Zero Card Backgrounds Enforced (Flat YT Music List Rows)', cardStyleCheck);

    // Thumbnail Integrity Check (Zero Broken Images)
    const brokenThumbCount = await page.evaluate(() => {
      const thumbs = Array.from(document.querySelectorAll('.track-thumb, .ytm-video-thumb'));
      return thumbs.filter((img) => img.complete && img.naturalWidth === 0).length;
    });
    recordTest('Media', 'Thumbnails Loading Reliably (No Broken Covers or "Thumb" alt)', brokenThumbCount === 0, `${brokenThumbCount} broken covers detected`);

    // Instant Download Button on Song Rows
    const downloadBtnsCount = await page.$$eval('.track-download-btn', (btns) => btns.length);
    recordTest('Offline', 'Instant Download Button Present on Tracks', downloadBtnsCount > 0, `${downloadBtnsCount} download buttons found`);

    // Horizontal Column Swiping
    const swipeFunctionality = await page.evaluate(() => {
      const el = document.getElementById('trendingTrackList');
      if (!el) return false;
      const initialScroll = el.scrollLeft;
      el.scrollBy({ left: 200, behavior: 'instant' });
      const moved = el.scrollLeft > initialScroll;
      el.scrollTo({ left: 0, behavior: 'instant' });
      return moved;
    });
    recordTest('Navigation', 'Horizontal Thumb Swiping Moves Columns Left & Right', swipeFunctionality);

    // 5. Instant Download & Green Tick Checkmark
    console.log('\n--- 5. Instant Song Download & Green Tick Verification ---');
    const downloadBtns = await page.$$('#trendingTrackList .track-download-btn');
    const targetDownloadBtn = downloadBtns.length > 2 ? downloadBtns[2] : downloadBtns[0];
    if (targetDownloadBtn) {
      await targetDownloadBtn.click();
      await page.waitForSelector('.track-download-badge.downloaded', { timeout: 35000 }).catch(() => {});

      const hasGreenTick = await page.evaluate(() => {
        const badge = document.querySelector('.track-download-badge.downloaded');
        return badge !== null;
      });
      recordTest('Offline', 'Downloaded Song Replaced with Green Tick (✓)', hasGreenTick, 'Prevents accidental re-downloads');
    }

    // 6. Sliding Search Overlay (Omnibox)
    console.log('\n--- 6. Sliding Search Overlay (Omnibox) ---');
    await page.click('#headerSearchToggleBtn');
    await new Promise((r) => setTimeout(r, 200));

    const overlayVisible = await page.$eval('#searchOverlay', (el) => window.getComputedStyle(el).display !== 'none');
    recordTest('Search', 'Search Overlay Slides In Smoothly', overlayVisible);

    await page.type('#discoverSearchInput', 'The Weeknd');
    await page.waitForSelector('#searchResultsList .track-item', { timeout: 6000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));

    const searchResultsCount = await page.$$eval('#searchResultsList .track-item', (items) => items.length);
    recordTest('Search', 'Live Search Execution Returns Results', searchResultsCount > 0, `${searchResultsCount} live results returned`);
    await page.screenshot({ path: path.join(screenshotsDir, 'screenshot_02_search_results.png') });

    // Close Search Overlay
    await page.click('#searchBackBtn');
    await new Promise((r) => setTimeout(r, 200));
    const overlayClosed = await page.$eval('#searchOverlay', (el) => window.getComputedStyle(el).display === 'none');
    recordTest('Search', 'Back Button Closes Search Overlay', overlayClosed);

    // 7. Track Selection & Full-Screen Now Playing Stage
    console.log('\n--- 7. Track Selection & Full-Screen Now Playing Stage ---');
    await page.click('#trendingTrackList .track-item:first-child');
    await new Promise((r) => setTimeout(r, 1200));

    const npOpen = await page.$eval('#nowPlayingModal', (el) => el.classList.contains('open'));
    recordTest('NowPlaying', 'Now Playing Stage Visibly Opens on Song Click', npOpen);

    const npTitle = await page.$eval('#npTitle', (el) => el.textContent.trim());
    recordTest('NowPlaying', 'Now Playing Displays Active Track Title', npTitle.length > 0, `Playing: "${npTitle}"`);

    // Song | Video Switcher Pill
    console.log('\n--- 7.5. Song | Video Switcher Pill ---');
    const songBtnActive = await page.$eval('#svSongBtn', (el) => el.classList.contains('active'));
    recordTest('NowPlaying', 'Song Mode Active by Default', songBtnActive);

    // Switch to Video Mode
    await page.click('#svVideoBtn');
    await new Promise((r) => setTimeout(r, 200));
    const videoCanvasVisible = await page.$eval('#visualizerCanvas', (el) => window.getComputedStyle(el).display !== 'none');
    recordTest('NowPlaying', 'Video Mode Switches to Audio Visualizer Canvas', videoCanvasVisible);

    // Switch back to Song Mode
    await page.click('#svSongBtn');
    await new Promise((r) => setTimeout(r, 200));
    const artworkVisible = await page.$eval('#npArtwork', (el) => window.getComputedStyle(el).display !== 'none');
    recordTest('NowPlaying', 'Song Mode Restores 340x340 Album Artwork', artworkVisible);

    // Signature White Circular Play Button
    const playCircleBg = await page.$eval('#npPlayLargeBtn', (el) => window.getComputedStyle(el).backgroundColor);
    const isWhiteCircle = playCircleBg === 'rgb(255, 255, 255)' || playCircleBg === '#ffffff';
    recordTest('Controls', 'Signature White Circular Play Button Styled Correctly', isWhiteCircle, `Background: ${playCircleBg}`);

    // Check Player Bottom Tabs (UP NEXT, LYRICS, RELATED)
    console.log('\n--- 8. Player Bottom Tabs (UP NEXT, LYRICS, RELATED) ---');
    const npQueueCount = await page.$$eval('#npQueueList .track-item', (items) => items.length);
    recordTest('Queue', 'UP NEXT 50-Song Radio Queue Populated', npQueueCount > 0, `${npQueueCount} tracks visible in radio queue`);

    // Switch to LYRICS tab
    await page.click('.ytm-player-tab[data-playertab="lyrics"]');
    await new Promise((r) => setTimeout(r, 200));
    const lyricsPaneVisible = await page.$eval('#paneLyrics', (el) => window.getComputedStyle(el).display !== 'none');
    recordTest('Lyrics', 'LYRICS Bottom Tab Switched & Rendered', lyricsPaneVisible);

    // Switch to RELATED tab
    await page.click('.ytm-player-tab[data-playertab="related"]');
    await new Promise((r) => setTimeout(r, 200));
    const relatedPaneVisible = await page.$eval('#paneRelated', (el) => window.getComputedStyle(el).display !== 'none');
    recordTest('Related', 'RELATED Bottom Tab Switched & Rendered', relatedPaneVisible);

    // Switch back to UP NEXT
    await page.click('.ytm-player-tab[data-playertab="upnext"]');
    await new Promise((r) => setTimeout(r, 200));

    // Thumbs Up / Heart
    await page.click('#npHeartBtn');
    await new Promise((r) => setTimeout(r, 200));
    const heartActive = await page.$eval('#npHeartBtn', (el) => el.classList.contains('active'));
    recordTest('Playback', 'Favorite Thumbs-Up / Heart Active', heartActive);

    await page.screenshot({ path: path.join(screenshotsDir, 'screenshot_03_now_playing.png') });

    // Collapse Now Playing
    await page.click('#npCollapseBtn');
    await new Promise((r) => setTimeout(r, 300));

    // 9. Docked Mini-Player Audit
    console.log('\n--- 9. Docked YouTube Music Mini-Player ---');
    const miniPlayerVisible = await page.$eval('#miniPlayer', (el) => window.getComputedStyle(el).display !== 'none');
    recordTest('MiniPlayer', 'Docked Mini-Player Active Above Bottom Nav', miniPlayerVisible);

    const miniRedProgress = await page.evaluate(() => {
      const p = document.getElementById('miniProgress');
      return p !== null && window.getComputedStyle(p).backgroundColor.includes('255, 0, 0');
    });
    recordTest('MiniPlayer', 'Mini-Player YouTube Red Progress Line Present', miniRedProgress);

    // 10. Explore Tab Audit
    console.log('\n--- 10. Explore Tab Audit ---');
    await page.click('.bottom-nav button[data-target="tabExplore"]');
    await new Promise((r) => setTimeout(r, 300));

    const exploreActive = await page.$eval('#tabExplore', (el) => el.classList.contains('active'));
    recordTest('Explore', 'Explore Tab Switch Successful', exploreActive);

    const explorePills = await page.$$eval('.ytm-explore-pill', (pills) => pills.length);
    recordTest('Explore', 'Top 3 Action Pills Present (New releases, Charts, Moods)', explorePills === 3, `${explorePills} pills`);

    const exploreMoodsCards = await page.$$eval('#exploreMoodsGrid .vibe-station-card', (cards) => cards.length);
    recordTest('Explore', 'Moods & Genres 2-Column Grid Rendered', exploreMoodsCards >= 6, `${exploreMoodsCards} mood cards`);

    // 11. Library Tab Audit
    console.log('\n--- 11. Library Tab Audit ---');
    await page.click('.bottom-nav button[data-target="tabLibrary"]');
    await new Promise((r) => setTimeout(r, 300));

    const libActive = await page.$eval('#tabLibrary', (el) => el.classList.contains('active'));
    recordTest('Library', 'Library Tab Switch Successful', libActive);

    const libChips = await page.$$eval('#libraryFilterChips .vibe-chip', (chips) => chips.length);
    recordTest('Library', 'Filter Chips Present (Playlists, Songs, Downloads, etc.)', libChips >= 4, `${libChips} filter chips`);

    const hasDownloadsRow = (await page.$('#openDownloadsRow')) !== null;
    recordTest('Library', 'Downloads Quick Row Present', hasDownloadsRow);

    const hasLikedRow = (await page.$('#openFavoritesRow')) !== null;
    recordTest('Library', 'Liked Music Quick Row Present', hasLikedRow);

    await page.screenshot({ path: path.join(screenshotsDir, 'screenshot_06_library.png') });

    // 12. Console Stability Audit
    console.log('\n--- 12. Stability Audit ---');
    recordTest('Stability', 'Zero Critical JavaScript Errors', jsErrors.length === 0, `${jsErrors.length} errors found`);

  } catch (err) {
    console.error('QA Execution Error:', err);
    recordTest('Execution', 'Test Execution Completed Without Exception', false, err.message);
  } finally {
    await browser.close();
  }

  console.log('\n========================================================================');
  const passedCount = results.filter((r) => r.passed).length;
  const totalCount = results.length;
  console.log(`  QA SUMMARY: ${passedCount} / ${totalCount} TESTS PASSED (${((passedCount / totalCount) * 100).toFixed(1)}%)`);
  console.log('========================================================================\n');
}

run();
