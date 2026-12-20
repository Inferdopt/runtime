import { pdfjs } from "./PdfPages";

// print resolution: the pages are drawn at about 150 dpi, sharp on paper
const PRINT_SCALE = 2.1;
// a page is kept as a JPEG of about this quality, not as its drawing: forty invoices stay a few megabytes
const PAGE_QUALITY = 0.9;

let printing = false;

const pageImage = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("page not drawn"))), "image/jpeg", PAGE_QUALITY));

// Prints a PDF with the browser's own dialog. The platform's frame shows no PDF itself, so its pages are drawn one
// after the other on one canvas, kept as pictures and printed from this page alone, one sheet each; where that
// fails, the PDF opens in a tab of its own to print there. A second click while it draws does nothing.
export async function printPdf(url: string): Promise<void> {
  if (printing) return;
  printing = true;
  const sheets = document.createElement("div");
  sheets.dataset.print = "";
  const style = document.createElement("style");
  style.textContent = "@media screen { [data-print] { display: none } } @media print { @page { margin: 0 } body > :not([data-print]) { display: none !important } [data-print] img { display: block; width: 100%; break-after: page } }";
  const pictures: string[] = [];
  const done = () => {
    sheets.remove();
    style.remove();
    pictures.forEach((picture) => URL.revokeObjectURL(picture));
    printing = false;
  };
  try {
    const library = await pdfjs();
    const task = library.getDocument({ url, useSystemFonts: true });
    const pdf = await task.promise;
    const canvas = document.createElement("canvas");
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: PRINT_SCALE });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      const picture = URL.createObjectURL(await pageImage(canvas));
      pictures.push(picture);
      const image = new Image();
      image.src = picture;
      await image.decode();
      sheets.append(image);
    }
    void task.destroy();
  } catch {
    done();
    window.open(url, "_blank", "noopener");
    return;
  }
  document.head.append(style);
  document.body.append(sheets);
  window.addEventListener("afterprint", done, { once: true });
  window.print();
}
