// @vitest-environment jsdom

import { describe, it, expect, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";

import { MarkdownRenderer } from "@/components/ui/MarkdownRenderer";
import { SandboxedCode } from "@/components/ui/SandboxedCode";
import {
  CspNonceProvider,
  useCspNonce,
} from "@/components/providers/CspNonceProvider";

afterEach(cleanup);

function runCode(language, code) {
  const content = `\`\`\`${language}\n${code}\n\`\`\``;

  render(<MarkdownRenderer content={content} />);

  fireEvent.click(
    screen.getByRole("button", { name: "Run Code" }),
  );
}

function getSandbox() {
  return screen.getByTitle(
    "Sandboxed educational code output",
  );
}

describe("Markdown security - T3.1", () => {
  it("renders normal Markdown content", () => {
    render(
      <MarkdownRenderer content="# ICT Lesson" />,
    );

    expect(
      screen.getByRole("heading", { name: "ICT Lesson" }),
    ).toBeTruthy();
  });

  it("does not render raw script elements", () => {
    const { container } = render(
      <MarkdownRenderer
        content={"# Lesson\n\n<script>alert(1)</script>"}
      />,
    );

    expect(container.querySelector("script")).toBeNull();
  });

  it("does not render raw HTML event handlers", () => {
    const { container } = render(
      <MarkdownRenderer
        content={'<img src="x" onerror="alert(1)">'}
      />,
    );

    expect(container.querySelector("[onerror]")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("blocks unsafe Markdown links", () => {
    render(
      <MarkdownRenderer
        content="[Unsafe](javascript:alert%281%29)"
      />,
    );

    expect(
      screen.getByText("Unsafe").getAttribute("href"),
    ).toBeNull();
  });

  it("blocks data URLs in Markdown links", () => {
    render(
      <MarkdownRenderer
        content="[Unsafe](data:text/html,test)"
      />,
    );

    expect(
      screen.getByText("Unsafe").getAttribute("href"),
    ).toBeNull();
  });

  it("preserves safe HTTPS links", () => {
    render(
      <MarkdownRenderer
        content="[Reference](https://example.com)"
      />,
    );

    const link = screen.getByRole("link", {
      name: "Reference",
    });

    expect(link.getAttribute("href"))
      .toBe("https://example.com/");

    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel"))
      .toBe("noopener noreferrer");
  });

  it("renders supported Markdown formatting", () => {
    const content = [
      "# Heading 1",
      "## Heading 2",
      "### Heading 3",
      "#### Heading 4",
      "",
      "**Bold text** and *Italic text*",
      "",
      "> Important information",
      "",
      "- First item",
      "- Second item",
      "",
      "1. Ordered item",
      "",
      "---",
      "",
      "`inline code`",
      "",
      "| Name | Value |",
      "| --- | --- |",
      "| ICT | 100 |",
    ].join("\n");

    const { container } = render(
      <MarkdownRenderer content={content} />,
    );

    expect(container.querySelector("h1")).toBeTruthy();
    expect(container.querySelector("h2")).toBeTruthy();
    expect(container.querySelector("h3")).toBeTruthy();
    expect(container.querySelector("h4")).toBeTruthy();
    expect(container.querySelector("strong")).toBeTruthy();
    expect(container.querySelector("em")).toBeTruthy();
    expect(container.querySelector("ul")).toBeTruthy();
    expect(container.querySelector("ol")).toBeTruthy();
    expect(container.querySelector("hr")).toBeTruthy();
    expect(container.querySelector("code")).toBeTruthy();
    expect(container.querySelector("table")).toBeTruthy();
    expect(container.querySelector("thead")).toBeTruthy();
    expect(container.querySelector("tbody")).toBeTruthy();
    expect(container.querySelector("th")).toBeTruthy();
    expect(container.querySelector("td")).toBeTruthy();
  });

  it("preserves a custom renderer class", () => {
    const { container } = render(
      <MarkdownRenderer
        content="Lesson"
        className="custom-markdown"
      />,
    );

    expect(
      container.firstElementChild.classList.contains(
        "custom-markdown",
      ),
    ).toBe(true);
  });
});

describe("HTML preview sanitization - T3.1", () => {
  it("does not display an iframe before Run Code", () => {
    render(
      <MarkdownRenderer
        content={"```html\n<p>Hello</p>\n```"}
      />,
    );

    expect(
      screen.queryByTitle(
        "Sandboxed educational code output",
      ),
    ).toBeNull();
  });

  it("preserves allowed HTML content", () => {
    runCode(
      "html",
      "<h2>Safe heading</h2><p>Hello</p>",
    );

    const frame = getSandbox();
    const source = frame.getAttribute("srcdoc");

    expect(source).toContain("<h2>Safe heading</h2>");
    expect(source).toContain("<p>Hello</p>");
    expect(frame.getAttribute("sandbox")).toBe("");
  });

  it("removes scripts and event handlers", () => {
    runCode(
      "html",
      '<p onclick="alert(1)">Safe text</p>' +
      "<script>alert(1)</script>",
    );

    const source = getSandbox().getAttribute("srcdoc");

    expect(source).toContain("<p>Safe text</p>");
    expect(source).not.toContain("<script>");
    expect(source).not.toContain("onclick=");
    expect(source).not.toContain("alert(1)");
  });

  it("removes forbidden embedded elements", () => {
    runCode(
      "html",
      "<iframe src='https://example.com'></iframe>" +
      "<object></object>" +
      "<embed src='test'>" +
      "<form><input></form>" +
      "<svg></svg>" +
      "<math></math>" +
      "<p>Safe content</p>",
    );

    const source = getSandbox().getAttribute("srcdoc");

    for (const tag of [
      "iframe",
      "object",
      "embed",
      "form",
      "svg",
      "math",
    ]) {
      expect(source).not.toContain(`<${tag}`);
    }

    expect(source).toContain("<p>Safe content</p>");
  });

  it("removes unauthorized HTML attributes", () => {
    runCode(
      "html",
      '<p data-test="x" aria-label="x" ' +
      'style="color:red" id="test">Text</p>',
    );

    const source = getSandbox().getAttribute("srcdoc");

    expect(source).toContain("<p>Text</p>");
    expect(source).not.toContain("data-test=");
    expect(source).not.toContain("aria-label=");
    expect(source).not.toContain('style="color:red"');
    expect(source).not.toContain('id="test"');
  });

  it("preserves allowed table attributes", () => {
    runCode(
      "html",
      '<table><tbody><tr><td colspan="2">' +
      "Cell</td></tr></tbody></table>",
    );

    expect(getSandbox().getAttribute("srcdoc"))
      .toContain('colspan="2"');
  });
});

describe("Sandboxed execution - T3.2", () => {
  it("disables scripts for HTML previews", () => {
    render(
      <SandboxedCode
        code="<p>Hello</p>"
        language="html"
      />,
    );

    const frame = getSandbox();

    expect(frame.hasAttribute("sandbox")).toBe(true);
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("referrerpolicy"))
      .toBe("no-referrer");
  });

  it("allows JavaScript without same-origin permission", () => {
    render(
      <SandboxedCode
        code='console.log("Hello")'
        language="javascript"
      />,
    );

    const frame = getSandbox();
    const sandbox = frame.getAttribute("sandbox");

    expect(sandbox).toBe("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
    expect(sandbox).not.toContain("allow-popups");
    expect(sandbox).not.toContain("allow-forms");
    expect(sandbox).not.toContain("allow-top-navigation");
  });

  it("includes restrictive CSP directives", () => {
    render(
      <SandboxedCode
        code="console.log(1)"
        language="javascript"
      />,
    );

    const source = getSandbox().getAttribute("srcdoc");

    expect(source).toContain("default-src 'none'");
    expect(source).toContain("connect-src 'none'");
    expect(source).toContain("object-src 'none'");
    expect(source).toContain("frame-src 'none'");
    expect(source).toContain("base-uri 'none'");
    expect(source).toContain("form-action 'none'");
  });

  it("encodes script-closing characters in user code", () => {
    render(
      <SandboxedCode
        code={'</script><script>alert(1)</script>'}
        language="javascript"
      />,
    );

    const source = getSandbox().getAttribute("srcdoc");

    expect(source).not.toContain(
      "</script><script>alert(1)</script>",
    );

    expect(source).toContain("\\u003c/script>");
  });

  it.each(["javascript", "js"])(
    "routes %s code into the sandbox",
    (language) => {
      runCode(language, 'console.log("Hello")');

      const frame = getSandbox();

      expect(frame.getAttribute("sandbox"))
        .toBe("allow-scripts");

      expect(frame.getAttribute("srcdoc"))
        .toContain("console.log");
    },
  );

  it("reports unsupported Python execution", () => {
    runCode("python", 'print("Hello")');

    expect(
      screen.getByText(
        "Python execution is not supported in the browser.",
      ),
    ).toBeTruthy();

    expect(
      screen.queryByTitle(
        "Sandboxed educational code output",
      ),
    ).toBeNull();
  });

  it("reports unsupported programming languages", () => {
    runCode("sql", "SELECT 1;");

    expect(
      screen.getByText(
        "Execution is not supported for sql.",
      ),
    ).toBeTruthy();
  });
});

describe("CSP nonce provider", () => {
  function NonceReader() {
    const nonce = useCspNonce();

    return <span>{nonce ?? "No nonce"}</span>;
  }

  it("provides the configured nonce", () => {
    render(
      <CspNonceProvider nonce="test-nonce-123">
        <NonceReader />
      </CspNonceProvider>,
    );

    expect(
      screen.getByText("test-nonce-123"),
    ).toBeTruthy();
  });

  it("handles an absent provider", () => {
    render(<NonceReader />);

    expect(screen.getByText("No nonce")).toBeTruthy();
  });

  it("handles an undefined nonce", () => {
    render(
      <CspNonceProvider>
        <NonceReader />
      </CspNonceProvider>,
    );

    expect(screen.getByText("No nonce")).toBeTruthy();
  });

  it("passes the nonce into sandbox bootstrap scripts", () => {
    render(
      <CspNonceProvider nonce="test-nonce-123">
        <SandboxedCode
          code="console.log(1)"
          language="javascript"
        />
      </CspNonceProvider>,
    );

    expect(getSandbox().getAttribute("srcdoc"))
      .toContain('nonce="test-nonce-123"');
  });
});