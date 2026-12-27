import Image from "next/image";
import Link from "next/link";
import { BASE_PATH } from "./basePath";

/**
 * Pinned to the top-left corner of every page, above the laptop teardown overlay (z-100).
 * Uses the light version of the logo (white in place of maroon), because maroon is unreadable on the dark pages.
 */
export default function SiteLogo() {
  return (
    <Link
      href="/"
      aria-label="UBeenHere home"
      className="fixed left-4 top-3 sm:left-6 sm:top-5 z-[110] rounded-md py-1.5 sm:py-2 drop-shadow-[0_1px_4px_rgba(0,0,0,0.7)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 [body:has([data-teardown-mode])_&]:pointer-events-none"
    >
      <Image
        src={`${BASE_PATH}/ubeenhere-logo-light.webp`}
        alt=""
        width={640}
        height={236}
        sizes="120px"
        loading="eager"
        className="h-8 w-auto sm:h-10"
      />
    </Link>
  );
}
