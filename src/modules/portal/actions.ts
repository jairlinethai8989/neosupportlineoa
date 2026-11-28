'use server';

import {
  createPortalTicketAction as createPortalTicketLegacy,
  getPortalBootstrapAction as getPortalBootstrapLegacy,
  getPortalTicketDetailAction as getPortalTicketDetailLegacy,
  getSurveyTicketAction as getSurveyTicketLegacy,
  registerPortalCustomerAction as registerPortalCustomerLegacy,
  sendPortalMessageAction as sendPortalMessageLegacy,
  submitSurveyAction as submitSurveyLegacy,
  syncLiffCustomerProfileAction as syncLiffCustomerProfileLegacy,
} from '@/app/actions/portalActions';
import { getPortalRegistrationOptionsServer } from './service';
import type { PortalRegistrationOptionsInput } from './schemas';

export async function getPortalRegistrationOptionsAction(
  input?: PortalRegistrationOptionsInput
) {
  return getPortalRegistrationOptionsServer(input);
}

export async function createPortalTicketAction(
  input: Parameters<typeof createPortalTicketLegacy>[0]
) {
  return createPortalTicketLegacy(input);
}

export async function sendPortalMessageAction(
  ...args: Parameters<typeof sendPortalMessageLegacy>
) {
  return sendPortalMessageLegacy(...args);
}

export async function getSurveyTicketAction(ticketId: string) {
  return getSurveyTicketLegacy(ticketId);
}

export async function submitSurveyAction(
  ...args: Parameters<typeof submitSurveyLegacy>
) {
  return submitSurveyLegacy(...args);
}

export async function getPortalTicketDetailAction(
  input: Parameters<typeof getPortalTicketDetailLegacy>[0]
) {
  return getPortalTicketDetailLegacy(input);
}

export async function registerPortalCustomerAction(
  input: Parameters<typeof registerPortalCustomerLegacy>[0]
) {
  return registerPortalCustomerLegacy(input);
}

export async function syncLiffCustomerProfileAction(
  input: Parameters<typeof syncLiffCustomerProfileLegacy>[0]
) {
  return syncLiffCustomerProfileLegacy(input);
}

export async function getPortalBootstrapAction(
  input: Parameters<typeof getPortalBootstrapLegacy>[0]
) {
  return getPortalBootstrapLegacy(input);
}
