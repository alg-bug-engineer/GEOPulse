// Browser-only XLSX writer. Keep each sheet's XML streaming through DEFLATE;
// the download Blob only retains the compressed parts and the ZIP directory.
async function collectorWorkbook(sheets) {
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pkg = "http://schemas.openxmlformats.org/package/2006";
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const entities = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "\r": "&#13;",
  };

  // OOXML uses _xHHHH_ for XML-forbidden UTF-16 units. Escape a literal
  // introducer in the same pass to keep user text such as "_x0041_" intact.
  function escapeText(text) {
    return text.replace(
      /_(?=[xX][0-9a-fA-F]{4}_)|[&<>"\u0000-\u0008\u000b-\u001f\ud800-\udfff\ufffe\uffff]/gu,
      (char) =>
        entities[char] ??
        "_x" +
          char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") +
          "_",
    );
  }
  function column(index) {
    let letters = "";
    for (let n = index + 1; n; n = Math.floor((n - 1) / 26))
      letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
    return letters;
  }

  if (!Array.isArray(sheets)) throw Error("导出的工作表列表无效");
  if (!sheets.length) sheets = [{ name: "空表", headers: [], rows: [] }];
  if (sheets.length + 5 >= 0xffff)
    throw Error("工作表过多，超出 ZIP 文件数量限制");
  const names = new Set();
  for (const { name, headers, rows } of sheets) {
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 31 ||
      /[\\/:*?\[\]]|^'|'$/.test(name) ||
      names.has(name.toLowerCase())
    )
      throw Error("工作表名称无效或重复：" + name);
    names.add(name.toLowerCase());
    if (!Array.isArray(headers) || !Array.isArray(rows))
      throw Error(name + " 的表头或数据行无效");
    if (headers.length > 16384)
      throw Error(name + " 超出 Excel 的 16384 列限制");
    if (rows.length + 1 > 1048576)
      throw Error(name + " 含表头超过 Excel 的 1048576 行限制，请分批导出");
  }

  function* worksheet({ name, headers, widths, rows }) {
    const cols = Array.from(headers, (_, i) => column(i));
    const range = cols.length ? "A1:" + cols.at(-1) + (rows.length + 1) : "A1";
    yield xml + `<worksheet xmlns="${main}"><dimension ref="${range}"/>`;
    if (cols.length) {
      yield `<sheetViews><sheetView workbookViewId="0">
        <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
        <selection pane="bottomLeft" activeCell="A2" sqref="A2"/>
      </sheetView></sheetViews><cols>`;
      for (let i = 0; i < cols.length; i++) {
        const width = widths?.[i] ?? 18;
        if (!Number.isFinite(width) || width <= 0 || width > 255)
          throw Error(
            name + " 的 " + cols[i] + " 列宽无效，应大于 0 且不超过 255",
          );
        yield `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
      }
      yield "</cols>";
    }
    yield "<sheetData>";
    for (let r = 1; r <= rows.length + 1; r++) {
      const row = r === 1 ? headers : rows[r - 2];
      if (!Array.isArray(row) || row.length > cols.length)
        throw Error(name + " 第 " + r + " 行数据无效或超出表头列数");
      if (!cols.length) continue;
      const style = r === 1 ? 1 : r % 2 ? 3 : 2;
      yield r === 1 ? '<row r="1" ht="28" customHeight="1">' : `<row r="${r}">`;
      for (let c = 0; c < cols.length; c++) {
        const ref = cols[c] + r;
        const value = row[c] ?? "";
        const cell = `<c r="${ref}" s="${style}"`;
        if (typeof value === "number") {
          if (!Number.isFinite(value))
            throw Error(name + " " + ref + " 数值无效");
          yield cell + ` t="n"><v>${value}</v></c>`;
        } else {
          // Never write a formula, even for text beginning with =, +, - or @.
          const text = String(value);
          if (text.length > 32767)
            throw Error(
              name + " " + ref + " 超过 Excel 的 32767 字符限制，请拆分内容",
            );
          yield cell +
            ' t="inlineStr"><is><t xml:space="preserve">' +
            escapeText(text) +
            "</t></is></c>";
        }
      }
      yield "</row>";
    }
    yield "</sheetData>";
    if (cols.length) yield `<autoFilter ref="${range}"/>`;
    yield "</worksheet>";
  }

  const styles =
    xml +
    `<styleSheet xmlns="${main}">
    <fonts count="2">
      <font><sz val="11"/><color rgb="FF203447"/><name val="Microsoft YaHei"/></font>
      <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font>
    </fonts>
    <fills count="4">
      <fill><patternFill patternType="none"/></fill>
      <fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FF183654"/></patternFill></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FFF0F6FB"/></patternFill></fill>
    </fills>
    <borders count="1"><border/></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="4">
      <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
      <xf fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">
        <alignment vertical="center" horizontal="center" wrapText="1"/>
      </xf>
      <xf fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">
        <alignment vertical="top" wrapText="1"/>
      </xf>
      <xf fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1" applyAlignment="1">
        <alignment vertical="top" wrapText="1"/>
      </xf>
    </cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`;

  // The ZIP local header and its central directory entry use a shared set
  // of little-endian fields. All package filenames are fixed ASCII paths.
  function header(path, crc, size, packed, offset) {
    const central = offset != null;
    const base = central ? 6 : 4;
    const bytes = new Uint8Array((central ? 46 : 30) + path.length);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
    if (central) {
      view.setUint16(4, 20, true);
      view.setUint32(42, offset, true);
    }
    view.setUint16(base, 20, true); // ZIP 2.0
    view.setUint16(base + 4, 8, true); // DEFLATE
    view.setUint16(base + 8, 0x21, true); // 1980-01-01
    view.setUint32(base + 10, crc, true);
    view.setUint32(base + 14, packed, true);
    view.setUint32(base + 18, size, true);
    view.setUint16(base + 22, path.length, true);
    bytes.set(path, bytes.length - path.length);
    return bytes;
  }
  const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
    for (let j = 0; j < 8; j++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
    return i;
  });
  const encoder = new TextEncoder();
  const files = [],
    directory = [];
  let offset = 0,
    directorySize = 0;
  function checkZip(n) {
    if (n >= 0xffffffff)
      throw Error("导出内容超过 ZIP 的 4 GiB 限制，请分批导出");
  }
  async function add(path, source) {
    const filename = encoder.encode(path);
    const parts = (typeof source === "string" ? [source] : source)[
      Symbol.iterator
    ]();
    let size = 0,
      crc = -1,
      failure;
    const stream = new ReadableStream({
      pull(controller) {
        try {
          let chunk = "";
          while (chunk.length < 65536) {
            const part = parts.next();
            if (part.done) break;
            chunk += part.value;
          }
          if (!chunk) return controller.close();
          const bytes = encoder.encode(chunk);
          size += bytes.length;
          checkZip(size);
          for (let i = 0; i < bytes.length; i++)
            crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
          controller.enqueue(bytes);
        } catch (error) {
          // Response.blob() in Chrome masks upstream errors as "Failed to
          // fetch". Preserve the exact sheet and cell for the export UI.
          failure = error;
          controller.error(error);
        }
      },
    });
    const compressed = stream.pipeThrough(new CompressionStream("deflate-raw"));
    const blob = await new Response(compressed).blob().catch(() => {
      throw failure || Error("无法压缩导出文件，请分批导出");
    });
    checkZip(offset + blob.size + 30 + filename.length);
    const args = [filename, ~crc, size, blob.size];
    const local = header(...args);
    const entry = header(...args, offset);
    files.push(local, blob);
    directory.push(entry);
    offset += local.length + blob.size;
    directorySize += entry.length;
    checkZip(offset + directorySize + 22);
  }

  const list = (render) =>
    sheets.map((sheet, i) => render(i + 1, sheet)).join("");
  await add(
    "[Content_Types].xml",
    xml +
      `<Types xmlns="${pkg}/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
    ${list((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${mime}.worksheet+xml"/>`)}
  </Types>`,
  );
  await add(
    "_rels/.rels",
    xml +
      `<Relationships xmlns="${pkg}/relationships">
    <Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>
  </Relationships>`,
  );
  await add(
    "xl/workbook.xml",
    xml +
      `<workbook xmlns="${main}" xmlns:r="${rel}">
    <bookViews><workbookView/></bookViews>
    <sheets>${list((i, sheet) => `<sheet name="${escapeText(sheet.name)}" sheetId="${i}" r:id="rId${i}"/>`)}</sheets>
  </workbook>`,
  );
  await add(
    "xl/_rels/workbook.xml.rels",
    xml +
      `<Relationships xmlns="${pkg}/relationships">
    ${list((i) => `<Relationship Id="rId${i}" Type="${rel}/worksheet" Target="worksheets/sheet${i}.xml"/>`)}
    <Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/>
  </Relationships>`,
  );
  await add("xl/styles.xml", styles);
  for (let i = 0; i < sheets.length; i++)
    await add("xl/worksheets/sheet" + (i + 1) + ".xml", worksheet(sheets[i]));

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, directory.length, true);
  end.setUint16(10, directory.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end], { type: mime + ".sheet" });
}
