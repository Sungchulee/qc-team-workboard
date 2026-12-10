// A small dependency-free XLSX writer for the read-only lab assignment export.
// All cells are inline strings, so user-entered duty text cannot become a formula.
const xml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[char]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')

const colName = (number) => {
  let result = ''
  for (let n = number; n; n = Math.floor((n - 1) / 26)) result = String.fromCharCode(65 + (n - 1) % 26) + result
  return result
}

const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="10"/><name val="Malgun Gothic"/></font><font><b/><sz val="16"/><color rgb="FF173A70"/><name val="Malgun Gothic"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Malgun Gothic"/></font><font><b/><sz val="10"/><color rgb="FF173A70"/><name val="Malgun Gothic"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2458A6"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE9FB"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFF5FD"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD4DDE9"/></left><right style="thin"><color rgb="FFD4DDE9"/></right><top style="thin"><color rgb="FFD4DDE9"/></top><bottom style="thin"><color rgb="FFD4DDE9"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

const worksheet = (sheet) => {
  const last = colName(sheet.columns.length)
  const rows = [
    { cells: [`Q-Flow · ${sheet.year} ${sheet.name}`], style: 1, height: 30, merge: true },
    { cells: [sheet.status], style: 2, height: 20, merge: true },
    { cells: [sheet.description], style: 2, height: 32, merge: true },
    { cells: [], height: 7 },
    { cells: sheet.columns.map(([label]) => label), style: 3, height: 25 },
    ...sheet.rows,
  ]
  const merges = []
  const sheetRows = rows.map((row, index) => {
    const n = index + 1
    if (row.merge) merges.push(`<mergeCell ref="A${n}:${last}${n}"/>`)
    const cells = row.cells.map((value, i) => typeof value === 'number' && Number.isFinite(value)
      ? `<c r="${colName(i + 1)}${n}" s="${row.style ?? 0}" t="n"><v>${value}</v></c>`
      : `<c r="${colName(i + 1)}${n}" s="${row.style ?? 0}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`).join('')
    return `<row r="${n}" ht="${row.height || 22}" customHeight="1">${cells}</row>`
  }).join('')
  const cols = sheet.columns.map(([, width], i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')
  const filter = sheet.filter && sheet.rows.length ? `<autoFilter ref="A5:${last}${rows.length}"/>` : ''
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${rows.length}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A6" sqref="A6"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${cols}</cols><sheetData>${sheetRows}</sheetData><mergeCells count="${merges.length}">${merges.join('')}</mergeCells>${filter}<printOptions horizontalCentered="1"/><pageMargins left="0.25" right="0.25" top="0.4" bottom="0.4" header="0.15" footer="0.15"/><pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;LQ-Flow · ${xml(sheet.year)}&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>`
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes) => {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
const write16 = (view, offset, value) => view.setUint16(offset, value, true)
const write32 = (view, offset, value) => view.setUint32(offset, value, true)
const concat = (chunks) => {
  const result = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}
const zip = (files) => {
  const encoder = new TextEncoder()
  const local = [], central = []
  let offset = 0
  for (const [filename, source] of files) {
    const name = encoder.encode(filename), data = encoder.encode(source), crc = crc32(data)
    const header = new Uint8Array(30 + name.length), head = new DataView(header.buffer)
    write32(head, 0, 0x04034b50); write16(head, 4, 20); write16(head, 6, 0x0800)
    write32(head, 14, crc); write32(head, 18, data.length); write32(head, 22, data.length)
    write16(head, 26, name.length); header.set(name, 30)
    local.push(header, data)
    const record = new Uint8Array(46 + name.length), view = new DataView(record.buffer)
    write32(view, 0, 0x02014b50); write16(view, 4, 20); write16(view, 6, 20)
    write16(view, 8, 0x0800); write32(view, 16, crc)
    write32(view, 20, data.length); write32(view, 24, data.length)
    write16(view, 28, name.length); write32(view, 42, offset); record.set(name, 46)
    central.push(record)
    offset += header.length + data.length
  }
  const directory = concat(central), end = new Uint8Array(22), view = new DataView(end.buffer)
  write32(view, 0, 0x06054b50); write16(view, 8, files.length); write16(view, 10, files.length)
  write32(view, 12, directory.length); write32(view, 16, offset)
  return concat([...local, directory, end])
}

export function buildLabWorkbook(sheets) {
  const types = ['<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>', '<Default Extension="xml" ContentType="application/xml"/>', '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>', '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>']
  const files = [
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/styles.xml', styles],
  ]
  sheets.forEach((sheet, i) => {
    types.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    files.push([`xl/worksheets/sheet${i + 1}.xml`, worksheet(sheet)])
  })
  files.push(['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join('')}</Types>`])
  files.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0" firstSheet="0"/></bookViews><sheets>${sheets.map((sheet, i) => `<sheet name="${xml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((sheet, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xml(sheet.name.replace(/'/g, "''"))}'!$1:$5</definedName>`).join('')}</definedNames></workbook>`])
  files.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`])
  return zip(files)
}
