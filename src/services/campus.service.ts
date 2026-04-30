import { prisma } from "@/lib/prisma";

// ========== 校区管理 ==========

export async function queryCampuses() {
  return prisma.campus.findMany({
    where: { deletedAt: null },
    orderBy: [{ sort: "asc" }, { createdAt: "asc" }],
  });
}

export async function createCampus(data: {
  name: string;
  shortName?: string;
  address?: string;
  contactName?: string;
  contactMobile?: string;
  sort?: number;
  priceTier?: number;
  city?: string;
  district?: string;
  contractCompanyName?: string;
  contractAddress?: string;
  contractPhone?: string;
  contractLegalRep?: string;
  contractSealUrl?: string;
}) {
  return prisma.campus.create({
    data: { ...data, status: 1 },
  });
}

export async function updateCampus(id: string, data: {
  name?: string;
  shortName?: string;
  address?: string;
  contactName?: string;
  contactMobile?: string;
  sort?: number;
  status?: number;
  priceTier?: number;
  city?: string;
  district?: string;
  contractCompanyName?: string;
  contractAddress?: string;
  contractPhone?: string;
  contractLegalRep?: string;
  contractSealUrl?: string;
}) {
  return prisma.campus.update({ where: { id }, data });
}

/** 软删除校区 */
export async function deleteCampus(id: string) {
  return prisma.campus.update({
    where: { id },
    data: { deletedAt: new Date(), status: 0 },
  });
}
