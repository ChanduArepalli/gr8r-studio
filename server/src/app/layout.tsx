export const metadata = { title: "gr8r studio API" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 40, color: "#1d1c1a" }}>{children}</body>
    </html>
  );
}
