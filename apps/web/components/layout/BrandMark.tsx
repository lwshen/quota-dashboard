export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <img
      className={`brand-mark ${className}`.trim()}
      src="/brand/quota-mark.png"
      width={28}
      height={25}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
