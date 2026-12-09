import Image from "next/image";
import type { SiteConfig, UiCopy } from "@/lib/content";
import sketch from "../../public/images/save-the-date-sketch.webp";
import { LoginForm } from "./LoginForm";
import { CityPair, OrnamentRule } from "./ornaments";

/** Login screen: the save-the-date sketch with an invitation-style card. */
export function LoginView({ site, ui, hunt }: { site: SiteConfig; ui: UiCopy; hunt?: { next: string; signupHref: string | null } }) {
  return (
    <main
      id="main"
      className="mx-auto grid min-h-dvh max-w-6xl items-center gap-0 px-4 pb-10 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:px-8"
      style={{ paddingTop: "calc(var(--safe-top) + 1rem)", paddingBottom: "calc(var(--safe-bottom) + 2.5rem)" }}
    >
      <div className="anim-rise relative mx-auto w-full max-w-md lg:max-w-none">
        <div className="relative overflow-hidden border border-[var(--line-soft)] bg-[#f1efe9] p-2 shadow-[var(--shadow-card)]">
          <div className="relative aspect-[1024/1000] w-full overflow-hidden lg:aspect-[1024/1280]">
            <Image
              src={sketch}
              alt={`Pencil sketch: ${site.couple.displayNames} walking through a garden arch with their dog — Join us for the wedding, ${site.weddingCity}, ${site.dates.display}`}
              fill
              priority
              placeholder="blur"
              sizes="(min-width: 1024px) 560px, (min-width: 480px) 448px, 92vw"
              className="object-cover object-top"
            />
          </div>
        </div>
      </div>

      <section
        aria-labelledby="login-title"
        className="anim-rise-2 card card-framed relative z-10 mx-auto -mt-16 w-full max-w-md px-7 pt-10 pb-8 sm:px-10 lg:mt-0"
      >
        <div className="text-center">
          <p className="eyebrow">{site.dates.display}</p>
          <p className="script mt-3 text-[3.2rem] leading-none text-gold">{site.couple.displayNames}</p>
          <OrnamentRule motif="rings" className="mt-4" width="max-w-[14rem]" />
          <h1 id="login-title" className="mt-5 text-3xl font-normal">
            {hunt ? ui.hunt.signInTitle : ui.login.title}
          </h1>
          <p className="mx-auto mt-2 max-w-xs text-ink-soft italic" data-testid={hunt ? "login-hunt" : undefined}>
            {hunt ? ui.hunt.signInBody : ui.login.intro}
          </p>
        </div>
        <div className="mt-7">
          <LoginForm next={hunt?.next} />
        </div>
        {hunt?.signupHref ? (
          <div className="mt-6 border-t border-[var(--line-soft)] pt-5 text-center" data-testid="login-hunt-signup">
            <p className="text-ink-soft">{ui.hunt.signUpPrompt}</p>
            <a className="btn btn-outline mt-3" href={hunt.signupHref}>
              {ui.hunt.signUpLink}
            </a>
            <p className="mt-2 text-sm text-ink-soft italic">{ui.hunt.signUpAfter}</p>
          </div>
        ) : null}
        <p className="mt-6 text-center text-sm text-ink-soft italic">
          {ui.login.help}{" "}
          <a className="link not-italic" href={`mailto:${site.contact.email}`}>
            {site.contact.email}
          </a>
        </p>
        <CityPair className="mt-7 opacity-80" />
      </section>
    </main>
  );
}
