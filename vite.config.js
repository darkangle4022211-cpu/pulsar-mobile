import { defineConfig } from 'vite';
import http from 'http';
import https from 'https';
import { execFile } from 'child_process';

const streamCache = new Map();
const ytdlpCommand = 'yt-dlp';

function resolveStreamWithYtDlp(videoIdOrUrl) {
  return new Promise((resolve) => {
    let clean = String(videoIdOrUrl || '').trim();
    if (clean.includes('v=')) {
      const m = clean.match(/v=([a-zA-Z0-9_-]{11})/);
      if (m) clean = m[1];
    } else if (clean.includes('youtu.be/')) {
      const m = clean.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
      if (m) clean = m[1];
    } else if (clean.startsWith('yt_')) {
      clean = clean.slice(3);
    }

    const rawUrl = clean.startsWith('http') ? clean : `https://www.youtube.com/watch?v=${clean}`;
    const targetUrl = rawUrl.replace('music.youtube.com', 'www.youtube.com');

    const cached = streamCache.get(clean) || streamCache.get(targetUrl);
    if (cached && cached.expiresAt > Date.now()) {
      return resolve({ success: true, streamUrl: cached.streamUrl });
    }

    const args = [
      '-g',
      '-f', '140/251/ba/18/b',
      '--extractor-args', 'youtube:player_client=android',
      '--no-warnings',
      '--no-playlist',
      '--no-check-certificates',
      '--socket-timeout', '10',
      targetUrl
    ];

    execFile(ytdlpCommand, args, { timeout: 25000 }, (err, stdout, stderr) => {
      if (err || !stdout || !stdout.trim()) {
        console.warn('[ViteBridge] yt-dlp error:', err ? err.message : stderr);
        return resolve({ success: false, error: err ? err.message : 'No stream found' });
      }
      const lines = stdout.trim().split('\n').map(l => l.trim()).filter(l => l.startsWith('http'));
      if (lines.length > 0) {
        const item = { streamUrl: lines[0], expiresAt: Date.now() + 2 * 3600 * 1000 };
        streamCache.set(targetUrl, item);
        streamCache.set(clean, item);
        streamCache.set(`yt_${clean}`, item);
        streamCache.set(videoIdOrUrl, item);
        resolve({ success: true, streamUrl: lines[0] });
      } else {
        resolve({ success: false, error: 'No streaming URL found in stdout' });
      }
    });
  });
}

function streamRemoteUrl(targetUrl, headers, res, onResponseHeaders) {
  const clientModule = targetUrl.startsWith('https') ? https : http;
  const remoteReq = clientModule.request(targetUrl, { method: 'GET', headers }, (remoteRes) => {
    if ((remoteRes.statusCode === 301 || remoteRes.statusCode === 302 || remoteRes.statusCode === 307) && remoteRes.headers.location) {
      return streamRemoteUrl(remoteRes.headers.location, headers, res, onResponseHeaders);
    }

    const respHeaders = onResponseHeaders ? onResponseHeaders(remoteRes) : {};
    if (!res.headersSent) {
      res.writeHead(remoteRes.statusCode || 200, respHeaders);
    }
    remoteRes.pipe(res);
  });

  remoteReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
      res.end(err.message);
    }
  });

  return remoteReq;
}

function pulsarBackendPlugin() {
  const handleRequest = async (req, res, next) => {
    const parsed = new URL(req.url, `http://${req.headers.host || '127.0.0.1:5174'}`);

    // 1. Resolve Audio Stream
    if (parsed.pathname === '/__pulsar/stream') {
      const id = parsed.searchParams.get('id') || parsed.searchParams.get('url') || '';
      if (!id) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: false, error: 'Missing id parameter' }));
      }

      const resolved = await resolveStreamWithYtDlp(id);
      if (resolved.success && resolved.streamUrl) {
        const proxiedUrl = `/__pulsar/proxy?url=${encodeURIComponent(resolved.streamUrl)}`;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: true, streamUrl: proxiedUrl, directUrl: resolved.streamUrl }));
      }

      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify(resolved));
    }

    // 2. Audio Stream Range-Enabled Proxy
    if (parsed.pathname === '/__pulsar/proxy') {
      const remoteUrl = parsed.searchParams.get('url');
      if (!remoteUrl) {
        res.writeHead(400, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        return res.end('Missing remote url');
      }

      const forwardHeaders = {
        'User-Agent': 'com.google.android.youtube/19.45.38 (Linux; U; Android 14; Pixel 8 Pro) gzip'
      };
      if (req.headers.range) forwardHeaders.range = req.headers.range;

      const remoteReq = streamRemoteUrl(remoteUrl, forwardHeaders, res, (remoteRes) => {
        const h = {
          'Content-Type': remoteRes.headers['content-type'] || 'audio/mp4',
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Range, Content-Type',
          'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges'
        };
        if (remoteRes.headers['content-length']) h['Content-Length'] = remoteRes.headers['content-length'];
        if (remoteRes.headers['content-range']) h['Content-Range'] = remoteRes.headers['content-range'];
        return h;
      });

      req.on('close', () => remoteReq.destroy());
      return remoteReq.end();
    }

    // 3. Audio Download Attachment Endpoint
    if (parsed.pathname === '/__pulsar/download') {
      const id = parsed.searchParams.get('id') || '';
      const title = parsed.searchParams.get('title') || 'Track';
      const artist = parsed.searchParams.get('artist') || 'Artist';
      const safeFilename = `${artist} - ${title}.m4a`.replace(/[\\/:*?"<>|]/g, '_');

      const resolved = await resolveStreamWithYtDlp(id);
      if (!resolved.success || !resolved.streamUrl) {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: false, error: 'Could not resolve audio stream' }));
      }

      const forwardHeaders = {
        'User-Agent': 'com.google.android.youtube/19.45.38 (Linux; U; Android 14; Pixel 8 Pro) gzip'
      };
      const remoteReq = streamRemoteUrl(resolved.streamUrl, forwardHeaders, res, (remoteRes) => {
        const h = {
          'Content-Type': remoteRes.headers['content-type'] || 'audio/mp4',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(safeFilename)}"`,
          'Access-Control-Allow-Origin': '*'
        };
        if (remoteRes.headers['content-length']) h['Content-Length'] = remoteRes.headers['content-length'];
        return h;
      });

      req.on('close', () => remoteReq.destroy());
      return remoteReq.end();
    }

    // 4. Autocomplete Suggestions
    if (parsed.pathname === '/__pulsar/suggest') {
      const q = parsed.searchParams.get('q') || '';
      if (!q.trim()) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify([]));
      }

      try {
        const gUrl = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q.trim())}`;
        const gRes = await fetch(gUrl);
        const gData = await gRes.json();
        const suggestions = Array.isArray(gData) && Array.isArray(gData[1]) ? gData[1].slice(0, 10) : [];
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify(suggestions));
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify([]));
      }
    }

    // 5. YouTube Music Search Proxy
    if (parsed.pathname === '/__pulsar/search') {
      const q = parsed.searchParams.get('q') || '';
      const limit = Math.min(Math.max(Number(parsed.searchParams.get('limit')) || 24, 5), 40);
      const postBody = {
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20240101.01.00',
            hl: 'en',
            gl: 'US'
          }
        },
        query: q.trim() || 'trending top hits 2026',
        params: 'EgWKAQIIAWoSEAQQAxAJEAoQBRAVEBEQDhAQ'
      };

      try {
        const searchRes = await fetch('https://music.youtube.com/youtubei/v1/search?prettyPrint=false', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(postBody)
        });
        const searchData = await searchRes.json();
        const sectionList = searchData.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [];

        const tracks = [];
        for (const s of sectionList) {
          const contents = s.musicShelfRenderer?.contents || s.itemSectionRenderer?.contents || [];
          for (const c of contents) {
            const item = c.musicResponsiveListItemRenderer;
            if (!item) continue;
            const flex = item.flexColumns || [];
            const title = flex[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text;
            const subRuns = flex[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
            const cleanRuns = subRuns.map(r => (r.text || '').trim()).filter(t => t && t !== '•');
            const artist = cleanRuns[0] || 'Artist';
            const album = cleanRuns[1] || 'Single';
            let durationStr = '3:30';
            for (const t of cleanRuns) {
              if (/^\d+:\d+(:\d+)?$/.test(t)) durationStr = t;
            }
            const videoId = item.playlistItemData?.videoId || item.navigationEndpoint?.watchEndpoint?.videoId;
            if (!title || !videoId) continue;

            // Canonical i.ytimg.com thumbnail is 100% reliable and immune to adblockers/GoogleUserContent blocks
            const coverUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

            tracks.push({
              id: 'yt_' + videoId,
              ytId: videoId,
              title,
              artist,
              album,
              durationStr,
              coverUrl,
              isOnline: true
            });
            if (tracks.length >= limit) break;
          }
          if (tracks.length >= limit) break;
        }

        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: true, tracks }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: false, error: e.message, tracks: [] }));
      }
    }

    // 6. YT Music Radio Queue Proxy (Similar Songs)
    if (parsed.pathname === '/__pulsar/radio') {
      let videoId = parsed.searchParams.get('id') || '';
      videoId = videoId.replace(/^yt_/, '').trim();
      const limit = Math.min(Math.max(Number(parsed.searchParams.get('limit')) || 35, 5), 50);

      if (!videoId) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: false, error: 'Missing videoId' }));
      }

      try {
        const body = {
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: '1.20240101.01.00',
              hl: 'en',
              gl: 'US'
            }
          },
          playlistId: 'RDAMVM' + videoId
        };
        const nextRes = await fetch('https://music.youtube.com/youtubei/v1/next', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const data = await nextRes.json();
        const tabs = data?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs || [];
        let contents = [];
        for (const t of tabs) {
          const c = t?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents;
          if (c && c.length > 0) {
            contents = c;
            break;
          }
        }

        const tracks = [];
        for (const item of contents) {
          const r = item.playlistPanelVideoRenderer;
          if (!r || !r.videoId || r.videoId === videoId) continue;

          const title = r.title?.runs?.[0]?.text || 'Track';
          const artist = r.shortBylineText?.runs?.[0]?.text || 'Artist';
          const durationStr = r.lengthText?.runs?.[0]?.text || '3:30';
          const coverUrl = `https://i.ytimg.com/vi/${r.videoId}/hqdefault.jpg`;

          tracks.push({
            id: 'yt_' + r.videoId,
            ytId: r.videoId,
            title,
            artist,
            album: 'Smart Radio Mix',
            durationStr,
            coverUrl,
            isOnline: true
          });
          if (tracks.length >= limit) break;
        }

        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: true, tracks }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        return res.end(JSON.stringify({ success: false, error: err.message, tracks: [] }));
      }
    }

    next();
  };

  return {
    name: 'pulsar-dev-bridge',
    configureServer(server) {
      server.middlewares.use(handleRequest);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleRequest);
    }
  };
}

export default defineConfig({
  plugins: [pulsarBackendPlugin()],
  server: {
    port: 5174,
    host: true
  },
  preview: {
    port: 5174,
    host: true
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
    assetsInlineLimit: 4096
  }
});
