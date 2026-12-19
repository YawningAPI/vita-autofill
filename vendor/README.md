# Vendor Dependencies

## pdf.js (Required for PDF text extraction)

Download the pre-built PDF.js from Mozilla:

Bundled: Mozilla pdf.js **v3.11.174** (Apache-2.0, UMD build for classic
`<script>` loading — no CDN at runtime, works offline).

To refresh from the project root:

```bash
curl -L https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js -o vendor/pdf.min.js
curl -L https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js -o vendor/pdf.worker.min.js
```

v3 UMD is used (not v4 ESM) because popup/fullpage load it via classic
scripts. DOCX files use the built-in extractor and do not require pdf.js.
