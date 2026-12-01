export function agyLoginCommands(accountId: string): { docker: string; local: string } {
  return {
    docker: `docker exec -it <容器名> node scripts/agy-login.mjs ${accountId}`,
    local: `node scripts/agy-login.mjs ${accountId}`,
  };
}
