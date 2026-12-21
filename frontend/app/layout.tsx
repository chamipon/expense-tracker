import "./globals.css";
import InstallSupport from "@/components/install-support";
export const viewport = { themeColor: "#235de0" };
export const metadata = {
  title: "Hearth · Household expenses",
  description: "Shared spending, splits and balances in CAD",
  icons: { icon: "/hearth.svg", apple: "/icon-180.png" },
  appleWebApp: { capable: true, title: "Hearth" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en-CA">
      <body>
        <InstallSupport />
        {children}
      </body>
    </html>
  );
}
