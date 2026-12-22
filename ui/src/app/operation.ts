import type { Text } from '../i18n';

export interface WorkbenchOperation {
  kind: 'action' | 'externalSdk' | 'handoffImport' | 'integrationEdit' | 'savePreview';
  label: Text;
}
