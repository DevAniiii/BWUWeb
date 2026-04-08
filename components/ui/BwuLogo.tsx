import Image from "next/image";

export default function BwuLogo({ size = 32 }: { size?: number }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="relative overflow-hidden rounded-lg"
    >
      <Image
        src="/imgs/logo.svg"
        alt="BWU Logo"
        fill
        className="object-contain"
        priority
      />
    </div>
  );
}