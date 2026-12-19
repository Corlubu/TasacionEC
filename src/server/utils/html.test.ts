import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeDeep, escapeHtml, toParagraphs } from "./html";

void test("escapa etiquetas y comillas", () => {
  assert.equal(
    escapeHtml(`<iframe src="file:///etc/passwd">'`),
    "&lt;iframe src=&quot;file:///etc/passwd&quot;&gt;&#39;",
  );
});

void test("escapa en profundidad sin tocar números, fechas ni null", () => {
  const d = new Date(0);
  const out = escapeDeep({
    address: "<img src=x>",
    n: 5,
    when: d,
    none: null,
    photos: [{ url: "https://a/b?x=1&y=2" }],
  });
  assert.equal(out.address, "&lt;img src=x&gt;");
  assert.equal(out.n, 5);
  assert.equal(out.when, d);
  assert.equal(out.none, null);
  assert.equal(out.photos[0]!.url, "https://a/b?x=1&amp;y=2");
});

void test("párrafos a partir de líneas en blanco", () => {
  assert.equal(toParagraphs("a\nb\n\nc"), "<p>a<br>b</p>\n<p>c</p>");
  assert.equal(toParagraphs(null), "");
});
