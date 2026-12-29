import { pageStyle } from "@/pickup/screens/styles";

export default function PickupLayout({ children }: LayoutProps<"/pickup">) {
  return <main className={`${pageStyle} gap-10 py-12`}>{children}</main>;
}
