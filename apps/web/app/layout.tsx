import "@fontsource-variable/inter/index.css";
import "./style.css";
export const metadata = {
  title: "Treyl — Everyday payments on Sui",
  description: "Send USDC, request a payment and explore Pay Together.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
