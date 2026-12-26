/**
 * Pure JavaScript Offline ID3 Tag Parser for Pulsar Mobile
 * Extracts Title, Artist, Album, Year, and embedded Cover Artwork (APIC)
 */

export async function parseAudioMetadata(file) {
  const defaultMeta = {
    title: cleanFileName(file.name),
    artist: 'Unknown Artist',
    album: 'Unknown Album',
    year: '',
    duration: 0,
    coverUrl: null,
    fileName: file.name,
    fileSize: file.size,
    type: file.type || 'audio/mpeg'
  };

  try {
    const sliceSize = Math.min(file.size, 512 * 1024);
    const buffer = await file.slice(0, sliceSize).arrayBuffer();
    const view = new DataView(buffer);

    // ID3v2 ("ID3")
    if (view.getUint8(0) === 0x49 && view.getUint8(1) === 0x44 && view.getUint8(2) === 0x33) {
      const version = view.getUint8(3);
      const tagSize = parseSyncsafeInt(view, 6);
      parseID3v2(view, version, Math.min(tagSize + 10, buffer.byteLength), defaultMeta);
    } else if (file.size >= 128) {
      // ID3v1 fallback
      const v1Buffer = await file.slice(file.size - 128).arrayBuffer();
      parseID3v1(new DataView(v1Buffer), defaultMeta);
    }
  } catch (err) {
    console.warn('ID3 metadata parsing notice:', err);
  }

  return defaultMeta;
}

function parseSyncsafeInt(view, offset) {
  return (
    ((view.getUint8(offset) & 0x7f) << 21) |
    ((view.getUint8(offset + 1) & 0x7f) << 14) |
    ((view.getUint8(offset + 2) & 0x7f) << 7) |
    (view.getUint8(offset + 3) & 0x7f)
  );
}

function parseID3v2(view, version, maxOffset, meta) {
  let offset = 10;
  const isV24 = version === 4;

  while (offset < maxOffset - 10) {
    const frameId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );

    if (frameId.charCodeAt(0) === 0) break;

    const frameSize = isV24 ? parseSyncsafeInt(view, offset + 4) : view.getUint32(offset + 4);
    if (frameSize <= 0 || offset + 10 + frameSize > maxOffset) break;

    const dataOffset = offset + 10;
    if (frameId === 'TIT2') {
      meta.title = decodeTextFrame(view, dataOffset, frameSize) || meta.title;
    } else if (frameId === 'TPE1') {
      meta.artist = decodeTextFrame(view, dataOffset, frameSize) || meta.artist;
    } else if (frameId === 'TALB') {
      meta.album = decodeTextFrame(view, dataOffset, frameSize) || meta.album;
    } else if (frameId === 'TYER' || frameId === 'TDRC') {
      meta.year = decodeTextFrame(view, dataOffset, frameSize) || meta.year;
    } else if (frameId === 'APIC' && !meta.coverUrl) {
      meta.coverUrl = decodeAPIC(view, dataOffset, frameSize);
    }

    offset += 10 + frameSize;
  }
}

function parseID3v1(view, meta) {
  if (view.getUint8(0) === 0x54 && view.getUint8(1) === 0x41 && view.getUint8(2) === 0x47) {
    const decode = (start, len) => {
      let str = '';
      for (let i = 0; i < len; i++) {
        const c = view.getUint8(start + i);
        if (c === 0) break;
        str += String.fromCharCode(c);
      }
      return str.trim();
    };
    meta.title = decode(3, 30) || meta.title;
    meta.artist = decode(33, 30) || meta.artist;
    meta.album = decode(63, 30) || meta.album;
    meta.year = decode(93, 4) || meta.year;
  }
}

function decodeTextFrame(view, offset, size) {
  if (size <= 1) return '';
  const encoding = view.getUint8(offset);
  const bytes = new Uint8Array(view.buffer, view.byteOffset + offset + 1, size - 1);
  const decoder = new TextDecoder(encoding === 1 || encoding === 2 ? 'utf-16' : 'utf-8');
  return decoder.decode(bytes).replace(/\0.*$/g, '').trim();
}

function decodeAPIC(view, offset, size) {
  try {
    let p = offset + 1;
    let mime = '';
    while (p < offset + size && view.getUint8(p) !== 0) {
      mime += String.fromCharCode(view.getUint8(p++));
    }
    p += 2; // skip mime null and picture type byte
    while (p < offset + size && view.getUint8(p) !== 0) p++; // skip description
    p++;

    const imgBytes = new Uint8Array(view.buffer, view.byteOffset + p, size - (p - offset));
    const blob = new Blob([imgBytes], { type: mime || 'image/jpeg' });
    return URL.createObjectURL(blob);
  } catch (_) {
    return null;
  }
}

function cleanFileName(name) {
  return (name || '').replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ').trim();
}

