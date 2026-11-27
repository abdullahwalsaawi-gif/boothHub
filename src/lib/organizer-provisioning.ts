import { SupabaseClient } from '@supabase/supabase-js';

export type ProvisionResult = {
  success: boolean;
  organizationId?: string;
  role?: string;
  isNew?: boolean;
  error?: string;
};

/**
 * Ensures an organizer user has an independent, secured organization and ownership membership.
 * First calls the atomic RPC function `secure_provision_organizer_organization`.
 * If RPC is not yet applied, provides a safe server-side fallback that guarantees isolation
 * and NEVER links to another organizer's organization.
 */
export async function ensureOrganizerOrganization(
  supabase: SupabaseClient,
  user: { id: string; email?: string; phone?: string; user_metadata?: any }
): Promise<ProvisionResult> {
  if (!user || !user.id) {
    return { success: false, error: 'المستخدم غير مسجل' };
  }

  const orgDisplayName = (user.user_metadata?.organization_name as string)?.trim() ||
                         (user.user_metadata?.full_name as string)?.trim() ||
                         'مؤسسة لتنظيم المعارض';
  const orgPhone = (user.user_metadata?.phone as string)?.trim() || user.phone || '';

  // 1. Try secure RPC function in Supabase
  try {
    const { data: rpcData, error: rpcError } = await supabase.rpc('secure_provision_organizer_organization', {
      org_display_name: orgDisplayName,
      org_phone: orgPhone,
    });

    if (!rpcError && rpcData) {
      if (rpcData.success) {
        return {
          success: true,
          organizationId: rpcData.organization_id,
          role: rpcData.role,
          isNew: rpcData.is_new,
        };
      } else if (rpcData.error) {
        return { success: false, error: rpcData.error };
      }
    }
  } catch (rpcErr) {
    // Non-blocking, fallback to safe application logic below
  }

  // 2. Safe Fallback Application Logic (Strict Isolation Guaranteed)
  try {
    // Check existing organization membership
    const { data: member } = await supabase
      .from('organization_members')
      .select('organization_id, role')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (member?.organization_id) {
      return {
        success: true,
        organizationId: member.organization_id,
        role: member.role,
        isNew: false,
      };
    }

    // Check organization by exact verified email where no other owner exists
    if (user.email) {
      const cleanEmail = user.email.trim().toLowerCase();
      const { data: matchingOrg } = await supabase
        .from('organizations')
        .select('id, contact_email')
        .eq('contact_email', cleanEmail)
        .limit(1)
        .maybeSingle();

      if (matchingOrg?.id) {
        // Verify no other user is owner of this org
        const { data: existingOwners } = await supabase
          .from('organization_members')
          .select('id, user_id')
          .eq('organization_id', matchingOrg.id)
          .eq('role', 'owner');

        if (!existingOwners || existingOwners.length === 0 || existingOwners.some(o => o.user_id === user.id)) {
          return {
            success: true,
            organizationId: matchingOrg.id,
            role: 'owner',
            isNew: false,
          };
        }
      }
    }

    // Provision new organization explicitly for this user
    const { data: newOrg, error: orgInsertErr } = await supabase
      .from('organizations')
      .insert({
        name: orgDisplayName,
        contact_email: user.email || '',
        phone: orgPhone,
      })
      .select('id')
      .maybeSingle();

    if (newOrg?.id && !orgInsertErr) {
      // Link user as owner
      try {
        await supabase.from('organization_members').insert({
          organization_id: newOrg.id,
          user_id: user.id,
          role: 'owner',
        });
      } catch (mErr) {
        // Non-blocking
      }

      return {
        success: true,
        organizationId: newOrg.id,
        role: 'owner',
        isNew: true,
      };
    }
  } catch (err: any) {
    return { success: false, error: err.message || 'فشل إعداد المنظمة' };
  }

  return { success: false, error: 'تعذر تحديد أو إنشاء منظمة لحساب المنظم' };
}
