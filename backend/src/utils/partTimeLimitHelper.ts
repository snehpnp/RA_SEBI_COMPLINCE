/**
 * Helper to enforce SEBI's 75 active-client cap for Part-Time Research Analysts.
 * Already-ACTIVE clients renewing/adding plans do not increase the active count.
 */
export async function checkPartTimeClientLimit(
  tenantObj: any,
  clientObj: any,
  dynamicDb: any
): Promise<{ allowed: boolean; activeCount?: number; limit?: number; message?: string }> {
  if (!tenantObj || tenantObj.raType !== 'PART_TIME') {
    return { allowed: true };
  }

  // If the client is already ACTIVE, renewing/buying another plan does not add a new active client
  if (clientObj && clientObj.status === 'ACTIVE') {
    return { allowed: true };
  }

  const tenantId = tenantObj._id || tenantObj.id;
  const activeCount = await dynamicDb.Client.countDocuments({
    tenantId,
    status: 'ACTIVE',
    deletedAt: null
  });

  if (activeCount >= 75) {
    return {
      allowed: false,
      activeCount,
      limit: 75,
      message: `Part-Time RA limit reached (${activeCount}/75 active clients). Cannot activate new clients. Please upgrade to Full-Time RA or deactivate inactive clients.`
    };
  }

  return { allowed: true, activeCount, limit: 75 };
}
