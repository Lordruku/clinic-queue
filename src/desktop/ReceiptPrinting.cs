using Microsoft.Web.WebView2.Core;
using System.Text.Json;

namespace QueueKiosk;

internal static class ReceiptPrinting
{
    internal static async Task<CoreWebView2PrintSettings> PrepareAsync(CoreWebView2 view, CoreWebView2Environment environment)
    {
        // Measure the receipt, not the WebView viewport. Include a small feed allowance.
        var dimensionsJson = await view.ExecuteScriptAsync("""
            (() => {
              const ticket = document.querySelector('.printable-ticket');
              if (!ticket) throw new Error('Receipt missing');
              // Keep the receipt at the start of the page even if the supplied
              // document inherits a full-height flex/grid or positioned layout.
              document.getElementById('queue-receipt-layout')?.remove();
              const layout = document.createElement('style');
              layout.id = 'queue-receipt-layout';
              layout.textContent = `
                html, body { display: block !important; margin: 0 !important; padding: 0 !important; height: auto !important; min-height: 0 !important; }
                .printable-ticket { display: flow-root !important; position: static !important; float: none !important; transform: none !important; margin: 0 auto !important; }
              `;
              document.body.appendChild(layout);
              const width = ticket.classList.contains('paper-58mm') ? 58 : 80;
              const height = Math.ceil(ticket.getBoundingClientRect().height * 25.4 / 96) + 2;
              if (!Number.isFinite(height) || height < 3) throw new Error('Invalid receipt height');
              document.getElementById('queue-receipt-page')?.remove();
              const style = document.createElement('style');
              style.id = 'queue-receipt-page';
              style.textContent = `@page { size: ${width}mm ${height}mm; margin: 0; }`;
              document.body.appendChild(style);
              return { width, height };
            })()
            """);
        using var dimensions = JsonDocument.Parse(dimensionsJson);
        var widthMm = dimensions.RootElement.GetProperty("width").GetDouble();
        var heightMm = dimensions.RootElement.GetProperty("height").GetDouble();
        var options = environment.CreatePrintSettings();
        options.ShouldPrintBackgrounds = true;
        options.Orientation = CoreWebView2PrintOrientation.Portrait;
        options.ScaleFactor = 1;
        options.MarginTop = 0; options.MarginBottom = 0; options.MarginLeft = 0; options.MarginRight = 0;
        options.MediaSize = CoreWebView2PrintMediaSize.Custom;
        options.PageWidth = widthMm / 25.4;
        options.PageHeight = heightMm / 25.4;
        options.ShouldPrintHeaderAndFooter = false;
        // CSS must agree with the native dimensions: otherwise Chromium can swap
        // width and height when a short roll receipt is wider than it is tall.
        return options;
    }
}
