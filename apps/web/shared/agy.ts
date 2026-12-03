import { localizeSource, type Lang } from "@/shared/i18n";

export function agyLoginCommands(accountId: string, lang: Lang = "zh"): { docker: string; local: string } {
  return {
    docker: `docker exec -it <${localizeSource("容器名", lang)}> node scripts/agy-login.mjs ${accountId}`,
    local: `node scripts/agy-login.mjs ${accountId}`,
  };
}
