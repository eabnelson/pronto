import s from "../studio-app.module.css";
/** Bounded CSV/TSV preview, including quoted cells and embedded newlines. */
export function delimitedRows(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < Math.min(text.length, 100_000) && rows.length < 100; i++) {
    const c = text[i]!;
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === delimiter || c === "\n")) {
      row.push(cell);
      cell = "";
      if (c === "\n") {
        rows.push(row);
        row = [];
      }
      if (row.length >= 30) break;
    } else if (c !== "\r") cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
export function DocumentPreview({
  text,
  name,
  mimeType,
}: {
  text: string;
  name: string;
  mimeType?: string | undefined;
}) {
  if (/\.(csv|tsv)$/i.test(name) || /csv|tab-separated/.test(mimeType ?? "")) {
    const rows = delimitedRows(text, /\.tsv$/i.test(name) ? "\t" : ",");
    return (
      <div className={s.documentPreview}>
        <table>
          <thead>
            <tr>
              {rows[0]?.map((cell, i) => (
                <th key={i}>{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1).map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <small>Preview of up to 100 rows. Download for the complete file.</small>
      </div>
    );
  }
  return (
    <div className={s.documentPreview}>
      <pre>{text.slice(0, 150_000)}</pre>
      {text.length > 150_000 && <small>Download to read the complete file.</small>}
    </div>
  );
}
