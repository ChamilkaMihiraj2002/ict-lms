import { describe, it, expect } from "vitest";
import { z } from "zod";
import { validateRequest } from "../../src/server/validation/request";

const schema = z.object({
  title: z.string().trim().min(1).max(100),
}).strict();

function makeRequest(body, headers = {}) {
  return new Request("http://localhost/api/test", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body,
  });
}

describe("Request body validation - T3.3", () => {
  it("accepts valid JSON and returns validated data", async () => {
    const request = makeRequest(
      JSON.stringify({ title: "  ICT Lesson  " }),
    );

    const result = await validateRequest(request, schema);

    expect(result).toEqual({
      success: true,
      data: { title: "ICT Lesson" },
    });
  });

  it("rejects an oversized Content-Length header", async () => {
    const request = makeRequest("{}", {
      "content-length": "1048577",
    });

    const result = await validateRequest(request, schema);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(413);
    expect(await result.response.json()).toEqual({
      error: "Request body too large",
    });
  });

  it("rejects a missing request body", async () => {
    const request = makeRequest(null);

    const result = await validateRequest(request, schema);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(400);
    expect(await result.response.json()).toEqual({
      error: "Request body is required",
    });
  });

  it("rejects oversized actual body content", async () => {
    const request = makeRequest(
      JSON.stringify({ title: "a".repeat(200) }),
    );

    const result = await validateRequest(request, schema, 64);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(413);
  });

  it("does not trust an understated Content-Length", async () => {
    const request = makeRequest(
      JSON.stringify({ title: "a".repeat(200) }),
      { "content-length": "2" },
    );

    const result = await validateRequest(request, schema, 64);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(413);
  });

  it("accepts a body exactly at the byte limit", async () => {
    const body = JSON.stringify({ title: "ICT" });
    const request = makeRequest(body);
    const bytes = new TextEncoder().encode(body).length;

    const result = await validateRequest(
      request,
      schema,
      bytes,
    );

    expect(result.success).toBe(true);
  });

  it("rejects malformed JSON", async () => {
    const request = makeRequest('{"title":');

    const result = await validateRequest(request, schema);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(400);
    expect(await result.response.json()).toEqual({
      error: "Invalid JSON request",
    });
  });

  it("rejects invalid UTF-8 content", async () => {
    const request = makeRequest(
      new Uint8Array([0xff, 0xfe]),
    );

    const result = await validateRequest(request, schema);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(400);
  });

  it("returns validation details for invalid fields", async () => {
    const request = makeRequest(
      JSON.stringify({ title: "" }),
    );

    const result = await validateRequest(request, schema);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(400);

    const response = await result.response.json();

    expect(response.error).toBe("Invalid input");
    expect(response.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "title",
          message: expect.any(String),
        }),
      ]),
    );
  });

  it("rejects unexpected fields", async () => {
    const request = makeRequest(
      JSON.stringify({
        title: "ICT",
        role: "ADMIN",
      }),
    );

    const result = await validateRequest(request, schema);

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(400);
  });

  it("rejects JSON null", async () => {
    const result = await validateRequest(
      makeRequest("null"),
      schema,
    );

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(400);
  });

  it("accepts valid Unicode content", async () => {
    const result = await validateRequest(
      makeRequest(JSON.stringify({ title: "සිංහල" })),
      schema,
    );

    expect(result.success).toBe(true);
    expect(result.data.title).toBe("සිංහල");
  });

  it("measures Unicode input in bytes", async () => {
    const body = JSON.stringify({
      title: "සිංහල".repeat(10),
    });

    const result = await validateRequest(
      makeRequest(body),
      schema,
      body.length,
    );

    expect(result.success).toBe(false);
    expect(result.response.status).toBe(413);
  });
});