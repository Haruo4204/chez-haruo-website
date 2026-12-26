"use strict";
// Draws the Chez Haruo logo files from the same grids as the app's packaging/brand-icons.py.
//   node tools/make-logo.js
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const { cabinet, word } = require("./brand-grids.json");

function toSvg(rows, label) {
  const paths = new Map();
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const color = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === color) end++;
      if (color) paths.set(color, `${paths.get(color) || ""}M${x} ${y}h${end - x}v1H${x}z`);
      x = end;
    }
  });
  const body = [...paths].map(([color, d]) => `<path fill="${color}" d="${d}"/>`).join("\n");
  const title = label ? ` role="img" aria-label="${label}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges"${title}>\n${body}\n</svg>\n`;
}
const grid = (lines, colors) => lines.map(line => [...line].map(c => colors[c] || null));
const save = (name, rows, label) => fs.writeFileSync(path.join(root, name), toSvg(rows, label));

save("favicon.svg", grid(cabinet, { "#": "#1b1820", B: "#c9b3e6", b: "#9f86c4", o: "#f39bb0", w: "#ffffff", k: "#1b1820" }), "Chez Haruo");
save("wordmark.svg", grid(word, { "#": "#ffffff", o: "#f39bb0" }), "Chez Haruo");
