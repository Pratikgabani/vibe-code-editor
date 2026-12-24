import {
  deletePlaygroundById,
  duplicatePlaygroundById,
  editPlaygroundById,
  getAllPlaygroundForUser,
} from "@/modules/dashboard/actions";
import { getCachedServerSession } from "@/lib/auth-session";
import ProjectTable from "@/modules/dashboard/components/project-table";

const DashboardPage = async () => {
  const [playgrounds, session] = await Promise.all([
    getAllPlaygroundForUser(),
    getCachedServerSession(),
  ]);

  return (
    <ProjectTable
      projects={playgrounds || []}
      userName={session?.user?.name ?? null}
      onDeleteProject={deletePlaygroundById}
      onUpdateProject={editPlaygroundById}
      onDuplicateProject={duplicatePlaygroundById}
    />
  );
};

export default DashboardPage;
