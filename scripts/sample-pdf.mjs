export function samplePdf(width = 612, height = 792) {
  const stream = 'BT /F1 22 Tf 48 725 Td (Lighthouse near the shore) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ]
  let doc = '%PDF-1.4\n', xref = 'xref\n0 6\n0000000000 65535 f \n'
  objects.forEach((o, i) => {
    xref += String(doc.length).padStart(10, '0') + ' 00000 n \n'
    doc += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'
  })
  return doc + xref + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + doc.length + '\n%%EOF\n'
}
