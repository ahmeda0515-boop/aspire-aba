export function canManageClinicalWorkflows(role: string | null | undefined): boolean {
  return role === "admin" || role === "org_admin" || role === "bcba";
}