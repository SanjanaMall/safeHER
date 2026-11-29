import fs from "fs";
import os from "os";
import path from "path";
import type { NextConfig } from "next";

// Place Next.js build artifacts outside OneDrive to prevent Windows readlink EINVAL errors
const webDir = fs.existsSync(path.join(process.cwd(), "app"))
  ? process.cwd()
  : path.join(process.cwd(), "apps", "web");

const isOneDrive = webDir.toLowerCase().includes("onedrive");
const distDir = isOneDrive
  ? path.relative(webDir, path.join(os.tmpdir(), "safeher-web-next"))
  : ".next-local";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  distDir,
  async rewrites() {
    const backendTarget = (
      process.env.BACKEND_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      "http://127.0.0.1:4000"
    ).replace(/\/+$/, "");

    return [
      {
        source: "/api/:path*",
        destination: `${backendTarget}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
