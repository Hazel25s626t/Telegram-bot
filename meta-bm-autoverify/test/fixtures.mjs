// Invented business used only by the tests. The identifiers are well formed but do not belong to anyone.
import { gstinCheckDigit } from '../extension/lib/validators.js';
const g14 = '10ABCPM1234F1Z';
export const GSTIN = g14 + gstinCheckDigit(g14);
export const PROFILE = {
  id: 'p1', legalName: 'MEERA HANDLOOM TEXTILES', tradingName: 'Meera Looms', entityType: 'sole_proprietorship', category: 'Textiles and apparel',
  incorporationDate: '2019-04-01', registrationNumber: '', udyamNumber: 'UDYAM-BR-26-0012345', gstin: GSTIN, cin: '', pan: '', metaIdKey: 'udyamNumber',
  addressLine1: '12, Shanti Bhawan, Boring Road', addressLine2: 'Sri Krishnapuri', city: 'Patna', district: 'Patna', state: 'Bihar', pincode: '800001', country: 'India',
  phone: '+919876543210', email: 'accounts@meeralooms.example', website: 'https://meeralooms.example', updatedAt: 'x',
};
export const UDYAM_LINES = [
  'Government of India', 'Ministry of Micro, Small and Medium Enterprises', 'UDYAM REGISTRATION CERTIFICATE',
  ['UDYAM REGISTRATION NUMBER', 'UDYAM-BR-26-0012345'], ['NAME OF ENTERPRISE', 'MEERA HANDLOOM TEXTILES'], ['MAJOR ACTIVITY', 'TRADING'],
  ['TYPE OF ORGANISATION', 'Proprietary'], 'OFFICIAL ADDRESS OF ENTERPRISE',
  ['Flat/Door/Block No.', '12', 'Name of Premises/ Building', 'Shanti Bhawan'], ['Village/Town', 'Sri Krishnapuri', 'Block', 'Patna Sadar'],
  ['Road/Street/Lane', 'Boring Road', 'City', 'Patna'], ['State', 'BIHAR', 'District', 'PATNA , Pin 800001'],
  ['Mobile', '9876543210', 'Email:', 'accounts@meeralooms.example'],
  ['DATE OF INCORPORATION / REGISTRATION OF ENTERPRISE', '01/04/2019'], ['DATE OF UDYAM REGISTRATION', '12/02/2021'],
];
export const GST_LINES = [
  'Government of India', 'Form GST REG-06', 'Registration Certificate', `Registration Number : ${GSTIN}`,
  ['1.', 'Legal Name', 'MEERA HANDLOOM TEXTILES'], ['2.', 'Trade Name, if any', 'Meera Looms'], ['3.', 'Additional trade names, if any', ''], ['4.', 'Constitution of Business', 'Proprietorship'],
  ['5.', 'Address of Principal Place of Business', 'Building No./Flat No.: 12'], 'Name Of Premises/Building: Shanti Bhawan', 'Road/Street: Boring Road', 'Locality/Sub Locality: Sri Krishnapuri',
  'City/Town/Village: Patna', 'District: Patna', 'State: Bihar', 'PIN Code: 800001', ['6.', 'Date of Liability', '01/07/2019'],
];
export const asText = (lines) => lines.map((l) => (Array.isArray(l) ? l.filter(Boolean).join('   ') : l)).join('\n');
