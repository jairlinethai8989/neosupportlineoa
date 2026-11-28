'use server';

import {
  getActiveTicketHandoffServer,
  getInboxConversationByIdServer,
  getInboxConversationByTicketIdServer,
  getInboxThreadServer,
  linkConversationToTicketServer,
  listInboxConversationsServer,
  listInboxMessagesPageServer,
  listStaffTransferTargetsServer,
  resolveActiveConversationForTicketServer,
  updateMyProfileQuickRepliesServer,
} from './service';
import type {
  GetInboxThreadInput,
  LinkConversationTicketInput,
  ListInboxConversationsInput,
} from './schemas';

export async function listInboxConversationsAction(input: ListInboxConversationsInput) {
  return listInboxConversationsServer(input);
}

export async function getInboxConversationByIdAction(id: string) {
  return getInboxConversationByIdServer(id);
}

export async function getInboxConversationByTicketIdAction(ticketId: string) {
  return getInboxConversationByTicketIdServer(ticketId);
}

export async function getInboxThreadAction(input: GetInboxThreadInput) {
  return getInboxThreadServer(input);
}

export async function listInboxMessagesPageAction(input: GetInboxThreadInput) {
  return listInboxMessagesPageServer(input);
}

export async function linkConversationToTicketAction(input: LinkConversationTicketInput) {
  return linkConversationToTicketServer(input);
}

export async function getActiveTicketHandoffAction(ticketId: string) {
  return getActiveTicketHandoffServer(ticketId);
}

export async function listStaffTransferTargetsAction() {
  return listStaffTransferTargetsServer();
}

export async function resolveActiveConversationForTicketAction(
  ticketId: string,
  customerId: string | null
) {
  return resolveActiveConversationForTicketServer(ticketId, customerId);
}

export async function updateMyProfileQuickRepliesAction(input: {
  quickReplies?: string[];
  resolutionTemplates?: string[];
}) {
  return updateMyProfileQuickRepliesServer(input);
}
