'use server';

import {
  createMasterItemServer,
  deleteSlaRuleServer,
  deleteStaffProfileServer,
  getBrandingSettingsServer,
  getMyProfileSettingsBundleServer,
  getTicketNumberSettingsBundleServer,
  listAuditAgentsServer,
  listAuditLogsServer,
  listMasterItemsServer,
  listSlaRulesServer,
  listStaffManagementBundleServer,
  recordSystemAuditLogServer,
  saveBrandingSettingsServer,
  saveGoogleSheetsUrlServer,
  saveSlaRulesServer,
  saveTicketNumberConfigServer,
  seedTicketSequenceServer,
  toggleMasterItemStatusServer,
  updateMasterItemServer,
  updateMyProfileSettingsServer,
  updateMyProfileSignatureServer,
  updateMyProfileTemplatesServer,
  updateStaffPermissionsServer,
} from './service';
import type {
  CreateMasterItemInput,
  ListAuditLogsInput,
  MasterTableName,
  RecordAuditLogInput,
  SaveBrandingInput,
  SaveGoogleSheetsUrlInput,
  SaveSlaRulesInput,
  SaveTicketNumberConfigInput,
  SeedTicketSequenceInput,
  ToggleMasterItemInput,
  UpdateMasterItemInput,
  UpdateMyProfileInput,
  UpdateStaffPermissionsInput,
} from './schemas';

export async function recordSystemAuditLogAction(input: RecordAuditLogInput) {
  return recordSystemAuditLogServer(input);
}

export async function listAuditLogsAction(input: ListAuditLogsInput) {
  return listAuditLogsServer(input);
}

export async function listAuditAgentsAction() {
  return listAuditAgentsServer();
}

export async function getBrandingSettingsAction() {
  return getBrandingSettingsServer();
}

export async function saveBrandingSettingsAction(input: SaveBrandingInput) {
  return saveBrandingSettingsServer(input);
}

export async function listSlaRulesAction() {
  return listSlaRulesServer();
}

export async function deleteSlaRuleAction(ruleId: string) {
  return deleteSlaRuleServer(ruleId);
}

export async function saveSlaRulesAction(input: SaveSlaRulesInput) {
  return saveSlaRulesServer(input);
}

export async function listMasterItemsAction(table: MasterTableName) {
  return listMasterItemsServer(table);
}

export async function createMasterItemAction(input: CreateMasterItemInput) {
  return createMasterItemServer(input);
}

export async function updateMasterItemAction(input: UpdateMasterItemInput) {
  return updateMasterItemServer(input);
}

export async function toggleMasterItemStatusAction(input: ToggleMasterItemInput) {
  return toggleMasterItemStatusServer(input);
}

export async function saveGoogleSheetsUrlAction(input: SaveGoogleSheetsUrlInput) {
  return saveGoogleSheetsUrlServer(input);
}

export async function getMyProfileSettingsBundleAction() {
  return getMyProfileSettingsBundleServer();
}

export async function updateMyProfileSignatureAction(signatureUrl: string) {
  return updateMyProfileSignatureServer(signatureUrl);
}

export async function updateMyProfileSettingsAction(input: UpdateMyProfileInput) {
  return updateMyProfileSettingsServer(input);
}

export async function updateMyProfileTemplatesAction(params: {
  type: 'quick' | 'res';
  items: string[];
  action: 'add' | 'remove';
  detail?: unknown;
}) {
  return updateMyProfileTemplatesServer(params);
}

export async function listStaffManagementBundleAction() {
  return listStaffManagementBundleServer();
}

export async function deleteStaffProfileAction(staffId: string, staffName: string) {
  return deleteStaffProfileServer(staffId, staffName);
}

export async function updateStaffPermissionsAction(input: UpdateStaffPermissionsInput) {
  return updateStaffPermissionsServer(input);
}

export async function getTicketNumberSettingsBundleAction(projectId?: string | null) {
  return getTicketNumberSettingsBundleServer(projectId);
}

export async function saveTicketNumberConfigAction(input: SaveTicketNumberConfigInput) {
  return saveTicketNumberConfigServer(input);
}

export async function seedTicketSequenceAction(input: SeedTicketSequenceInput) {
  return seedTicketSequenceServer(input);
}
