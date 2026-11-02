import { listProjects } from "@/lib/modules/wire-sheets/projects";
import { ProjectList, WsShell, requireAccess } from "./shell";
import { NewProject } from "./ui";

export const dynamic = "force-dynamic";

/** Home: every project anyone has created, newest first. */
export default async function WireSheetsHome() {
  await requireAccess();
  return (
    <WsShell>
      <NewProject />
      <ProjectList projects={await listProjects()} />
    </WsShell>
  );
}
