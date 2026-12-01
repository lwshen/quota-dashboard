export function agyLoginCommand(accountId: string): string {
  return `docker exec -it <容器名> node scripts/agy-login.mjs ${accountId}`;
}
