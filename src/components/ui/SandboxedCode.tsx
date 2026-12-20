"use client";

import { useCspNonce } from "@/components/providers/CspNonceProvider";

interface SandboxedCodeProps {
  code: string;
  language: "html" | "javascript";
}

export function SandboxedCode({ code, language }: SandboxedCodeProps) {
  const nonce = useCspNonce();

  // Prevent user code from terminating the script element.
  const encodedCode = JSON.stringify(code).replace(/</g, "\\u003c");

  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data:",
    "connect-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  const htmlContent =
    language === "html"
      ? code
      : `
        <pre id="output"></pre>

        <script nonce="${nonce ?? ""}">
          const output = document.getElementById("output");

          console.log = (...args) => {
            output.textContent += args.map(String).join(" ") + "\\n";
          };

          window.addEventListener("error", (event) => {
            output.textContent += "Error: " + event.message + "\\n";
          });
        </script>

        <script nonce="${nonce ?? ""}">
          const script = document.createElement("script");
          script.textContent = ${encodedCode};
          document.body.appendChild(script);
        </script>
      `;

  const documentContent = `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">

        <meta
          http-equiv="Content-Security-Policy"
          content="${csp}"
        >

        <style>
          body {
            margin: 12px;
            font-family: Arial, sans-serif;
            overflow-wrap: anywhere;
          }

          pre {
            white-space: pre-wrap;
            font-family: monospace;
          }
        </style>
      </head>

      <body>
        ${htmlContent}
      </body>
    </html>
  `;

  return (
    <iframe
      title="Sandboxed educational code output"
      sandbox={language === "javascript" ? "allow-scripts" : ""}
      srcDoc={documentContent}
      referrerPolicy="no-referrer"
      className="w-full min-h-[180px] rounded-xl border border-slate-300 bg-white"
    />
  );
}
