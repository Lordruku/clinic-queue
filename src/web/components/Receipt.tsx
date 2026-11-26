import type { PrintDocument } from '../../server/printing/print-driver';
import { receiptDesignCss, receiptLayout } from '@shared/receipt';

export function Receipt({ document }: { document: PrintDocument }) {
  const layout = receiptLayout(document);
  return <>
    <style>{receiptDesignCss}</style>
    <h2>{layout.header}</h2>
    {layout.subheader && <p>{layout.subheader}</p>}<hr />
    <div className="receipt-number">{document.number}</div>
    {layout.lines.map((line, i) => <p key={i}>{line}</p>)}
    <hr />{layout.footer && <p>{layout.footer}</p>}
  </>;
}
