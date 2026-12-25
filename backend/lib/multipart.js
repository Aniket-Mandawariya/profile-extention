import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Pure-Node multipart/form-data parser with file persistence to uploadsDir.
 * Avoids external dependencies while safely handling binary video/image uploads.
 */
export async function parseMultipartRequest(req, uploadsDir, maxBytes = 250 * 1024 * 1024) {
  const contentType = req.headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw new Error('Invalid multipart/form-data header.');
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error(`Upload exceeds limit of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);

  const delimiter = Buffer.from(`--${boundary}`);
  const headerEndMarker = Buffer.from('\r\n\r\n');
  const fields = {};
  const files = [];

  let pos = body.indexOf(delimiter);
  while (pos !== -1) {
    const start = pos + delimiter.length;
    // Closing boundary "--"
    if (body[start] === 45 && body[start + 1] === 45) break;

    const partStart = body[start] === 13 && body[start + 1] === 10 ? start + 2 : start;
    const nextBoundary = body.indexOf(delimiter, partStart);
    if (nextBoundary === -1) break;

    const headerEnd = body.indexOf(headerEndMarker, partStart);
    if (headerEnd === -1 || headerEnd >= nextBoundary) {
      pos = nextBoundary;
      continue;
    }

    const rawHeaders = body.slice(partStart, headerEnd).toString('utf8');
    // Trim trailing CRLF before next boundary
    let contentEnd = nextBoundary;
    if (body[contentEnd - 2] === 13 && body[contentEnd - 1] === 10) {
      contentEnd -= 2;
    }
    const contentBuf = body.slice(headerEnd + 4, contentEnd);

    const nameMatch = rawHeaders.match(/name="([^"]+)"/i);
    const fileMatch = rawHeaders.match(/filename="([^"]*)"/i);
    const typeMatch = rawHeaders.match(/Content-Type:\s*([^\r\n]+)/i);

    const fieldName = nameMatch ? nameMatch[1] : 'field';
    if (fileMatch && fileMatch[1]) {
      const safeOriginal = path.basename(fileMatch[1]).replace(/[^a-zA-Z0-9._-]/g, '_');
      const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeOriginal}`;
      const savedPath = path.join(uploadsDir, uniqueName);
      fs.writeFileSync(savedPath, contentBuf);
      files.push({
        fieldName,
        originalName: fileMatch[1],
        savedName: uniqueName,
        filePath: savedPath,
        mimeType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
        size: contentBuf.length
      });
    } else {
      fields[fieldName] = contentBuf.toString('utf8');
    }

    pos = nextBoundary;
  }

  return { fields, files };
}
