import type { NextConfig } from "next";

const nextConfig: NextConfig = {
 
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
         
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline'", 
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: blob: https://res.cloudinary.com",
              "connect-src 'self'",
              "frame-ancestors 'none'",        
            ].join("; "),
          },
         
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
         
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
         
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
         
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
         
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
         
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
        ],
      },
     
      {
        source: "/api/auth/providers",
        headers: [
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },

  images: {
    domains: ["res.cloudinary.com"],
  },
};

export default nextConfig;
