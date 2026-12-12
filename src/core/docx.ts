import { strToU8, zipSync } from 'fflate';
import { overviewOf, stepTexts } from './narration';
import type { DocInput } from './pdf';
import { describeStep } from './steps';

/**
 * Plan 1J: the recording document as a Word file (.docx), the same content as the PDF: title, details, summary,
 * expected result, one block per step (sentence, what the tester said, screenshot), what the tester explained.
 * Written by hand (Office Open XML in a zip, with fflate): no extra library, works offline, full Unicode.
 */
export function buildStepDocDocx(input: DocInput): Uint8Array {
  const { draft, title, projectName, shots } = input;
  const ov = overviewOf(draft);
  const said = stepTexts(draft);
  const media: { name: string; bytes: Uint8Array; ext: 'png' | 'jpeg' }[] = [];
  const body: string[] = [];

  const p = (text: string, o: { style?: string; bold?: boolean; italic?: boolean; color?: string; size?: number; space?: number } = {}): void => {
    const rpr = [o.bold ? '<w:b/>' : '', o.italic ? '<w:i/>' : '', o.color ? `<w:color w:val="${o.color}"/>` : '', o.size ? `<w:sz w:val="${o.size * 2}"/>` : ''].join('');
    const ppr = [o.style ? `<w:pStyle w:val="${o.style}"/>` : '', o.space !== undefined ? `<w:spacing w:after="${o.space}"/>` : ''].join('');
    const runs = text.split('\n').map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`);
    body.push(`<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs.join('')}</w:p>`);
  };
  const image = (dataUrl: string): void => {
    const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(dataUrl);
    if (!m) return;
    const bytes = b64ToBytes(m[2]);
    const size = imageSize(bytes);
    if (!size) return;
    const ext = m[1] === 'png' ? 'png' : 'jpeg';
    const n = media.length + 1;
    media.push({ name: `image${n}.${ext}`, bytes, ext });
    // Fit in 6 x 4 inches (EMU: 914400 per inch).
    const maxW = 6 * 914400;
    const maxH = 4 * 914400;
    let cx = Math.min(maxW, size.w * 9525);
    let cy = Math.round((cx * size.h) / size.w);
    if (cy > maxH) {
      cx = Math.round((cx * maxH) / cy);
      cy = maxH;
    }
    body.push(
      `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Screenshot ${n}"/>` +
        `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
        `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${ext}"/><pic:cNvPicPr/></pic:nvPicPr>` +
        `<pic:blipFill><a:blip r:embed="rIdImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="6350"><a:solidFill><a:srgbClr val="E3E7EE"/></a:solidFill></a:ln></pic:spPr>` +
        `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    );
  };

  p(title || 'Recorded flow', { style: 'Title' });
  const grey = '6B7584';
  p(`${projectName} · page: ${draft.page} · feature: ${draft.feature}`, { color: grey, space: 0 });
  p(`Start: ${draft.startUrl}`, { color: grey, space: 0 });
  p(`Recorded ${new Date(draft.createdAt).toLocaleString()} · ${draft.steps.length} steps${input.author ? ` · by ${input.author}` : ''}`, { color: grey });
  p('Summary', { style: 'Heading1' });
  p(ov.summary);
  p('Expected result', { style: 'Heading1' });
  p(ov.conclusion);
  p('Steps', { style: 'Heading1' });
  for (const s of draft.steps) {
    p(`${s.idx}. ${describeStep(s)}`, { bold: true, size: 12, space: 40 });
    const meant = said.get(s.id);
    if (meant) p(`Tester: ${meant}`, { italic: true, color: '2B6CB0', space: 40 });
    if (s.type === 'manual') p('Manual step: the tester does this by hand.', { color: '9A6512', space: 40 });
    const img = s.screenshotId ? shots[s.screenshotId] : undefined;
    if (img) image(img);
  }
  if (ov.said.length) {
    p('What the tester explained', { style: 'Heading1' });
    for (const t of ov.said) p(t);
  }
  p(`Made with QA Forge · ${projectName}`, { color: grey, size: 8 });

  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    ),
    'docProps/core.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${esc(title || 'Recorded flow')}</dc:title><dc:creator>${esc(input.author ?? 'QA Forge')}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date(draft.createdAt).toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        media.map((m, i) => `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('') +
        `</Relationships>`,
    ),
    'word/styles.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}">` +
        `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="22"/><w:color w:val="1D2430"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
        `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>` +
        `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>` +
        `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="5B4BDB"/><w:sz w:val="28"/></w:rPr></w:style>` +
        `</w:styles>`,
    ),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
        `<w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ),
  };
  for (const m of media) files[`word/media/${m.name}`] = m.bytes;
  return zipSync(files, { level: 6 });
}

function esc(s: string): string {
  // Also drops characters XML 1.0 does not allow (control characters).
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pixel size of a PNG or JPEG, from its header. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], h: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23] };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      // SOF0..SOF15 hold the size (not DHT C4, JPG C8, DAC CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + len;
    }
  }
  return null;
}
