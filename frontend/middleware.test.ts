// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { middleware } from "./middleware";

const request = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost${path}`, {
    headers: cookie ? { cookie } : {},
  });

describe("middleware", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("redirects a visitor with no cookie to /login with a returnTo", () => {
    const response = middleware(request("/credits"));

    expect(response.headers.get("location")).toBe(
      "http://localhost/login?returnTo=%2Fcredits",
    );
  });

  it("lets any session cookie through without verifying it", () => {
    const response = middleware(request("/admin", "accessToken=stale"));

    expect(response.headers.get("location")).toBeNull();
  });

  it("leaves the decision to client guards when the cookie is not visible", () => {
    vi.stubEnv("SESSION_COOKIE_VISIBLE", "false");

    expect(middleware(request("/wallet")).headers.get("location")).toBeNull();
  });
});
