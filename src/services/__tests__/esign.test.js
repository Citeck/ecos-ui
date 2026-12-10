import { act } from '@testing-library/react';

import EsignService, { Esign } from '../esign';

import DialogManager from '@/components/common/dialogs/Manager';

let lastModalProps = null;

jest.mock('@/services/asyncCadesPlugin', () => ({
  __esModule: true,
  default: jest.fn()
}));

jest.mock('@/components/domain/Esign/EsignModal', () => ({
  __esModule: true,
  default: props => {
    lastModalProps = props;
    return null;
  }
}));

jest.mock('@/components/common/dialogs/Manager', () => ({
  __esModule: true,
  default: {
    showErrorDialog: jest.fn()
  }
}));

jest.mock('@/helpers/util', () => ({
  ...jest.requireActual('@/helpers/util'),
  t: value => value,
  getMLValue: value => value,
  objectByString: value => JSON.stringify(value)
}));

const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0));

describe('EsignService.selectCertificate and EsignComponent', () => {
  let initSpy;
  let getCertificatesSpy;
  let signDocumentSpy;

  beforeEach(() => {
    lastModalProps = null;
    document.body.innerHTML = '';
    jest.clearAllMocks();

    initSpy = jest.spyOn(Esign, 'init').mockResolvedValue({ mode: null });
    getCertificatesSpy = jest.spyOn(Esign, 'getCertificates');
    signDocumentSpy = jest.spyOn(Esign, 'signDocument').mockResolvedValue([{ success: true }]);
  });

  afterEach(() => {
    initSpy.mockRestore();
    getCertificatesSpy.mockRestore();
    signDocumentSpy.mockRestore();
  });

  it('auto-selects when a single valid certificate is available without calling signDocument', async () => {
    const singleCert = { id: 'DEV-0001', serialNumber: 'DEV-0001', thumbprint: 'thumb-1', subject: 'Single Cert' };
    getCertificatesSpy.mockResolvedValue([singleCert]);

    let promise;
    act(() => {
      promise = EsignService.selectCertificate();
    });

    await act(async () => {
      await flushPromises();
    });

    const result = await promise;

    expect(result).toEqual(singleCert);
    expect(signDocumentSpy).not.toHaveBeenCalled();
    expect(document.body.childNodes.length).toBe(0);
  });

  it('resolves selected certificate when multiple certificates exist and user confirms selection', async () => {
    const certA = { id: 'SN-1', thumbprint: 'thumb-1', subject: 'Cert A' };
    const certB = { id: 'SN-2', thumbprint: 'thumb-2', subject: 'Cert B' };
    getCertificatesSpy.mockResolvedValue([certA, certB]);

    let promise;
    act(() => {
      promise = EsignService.selectCertificate();
    });

    await act(async () => {
      await flushPromises();
    });

    expect(lastModalProps).toBeTruthy();
    expect(lastModalProps.isOpen).toBe(true);
    expect(lastModalProps.certificates).toEqual([certA, certB]);

    act(() => {
      lastModalProps.onSign(certB);
    });

    const selected = await promise;

    expect(selected).toEqual(certB);
    expect(signDocumentSpy).not.toHaveBeenCalled();
    expect(document.body.childNodes.length).toBe(0);
  });

  it('resolves null cleanly when user cancels/closes the certificate modal', async () => {
    const certA = { id: 'SN-1', thumbprint: 'thumb-1', subject: 'Cert A' };
    const certB = { id: 'SN-2', thumbprint: 'thumb-2', subject: 'Cert B' };
    getCertificatesSpy.mockResolvedValue([certA, certB]);

    let promise;
    act(() => {
      promise = EsignService.selectCertificate();
    });

    await act(async () => {
      await flushPromises();
    });

    act(() => {
      lastModalProps.onHideModal();
      // Repeating onHideModal must remain safe and idempotent.
      lastModalProps.onHideModal();
    });

    const selected = await promise;

    expect(selected).toBeNull();
    expect(signDocumentSpy).not.toHaveBeenCalled();
    expect(document.body.childNodes.length).toBe(0);
  });

  it('resolves null when error dialog (e.g. NO_CERTIFICATES_MESSAGE) is closed', async () => {
    getCertificatesSpy.mockRejectedValue({
      messageTitle: 'esign.message.no-certificates',
      messageDescription: ''
    });

    let promise;
    act(() => {
      promise = EsignService.selectCertificate();
    });

    await act(async () => {
      await flushPromises();
    });

    expect(DialogManager.showErrorDialog).toHaveBeenCalledTimes(1);
    const dialogArgs = DialogManager.showErrorDialog.mock.calls[0][0];
    expect(dialogArgs.buttons).toEqual([]);
    expect(typeof dialogArgs.onClose).toBe('function');

    act(() => {
      dialogArgs.onClose();
    });

    const selected = await promise;

    expect(selected).toBeNull();
    expect(document.body.childNodes.length).toBe(0);
  });

  it('preserves legacy Esign.sign flow when handleSelectCert is not passed', async () => {
    const singleCert = { id: 'SN-1', thumbprint: 'thumb-1', subject: 'Legacy Cert', friendlySubjectInfo: [] };
    getCertificatesSpy.mockResolvedValue([singleCert]);
    const onSigned = jest.fn();

    act(() => {
      EsignService.sign(['emodel/doc@1'], { onSigned });
    });

    await act(async () => {
      await flushPromises();
    });

    expect(signDocumentSpy).toHaveBeenCalledWith(['emodel/doc@1'], singleCert, expect.any(Function));
    expect(onSigned).toHaveBeenCalledTimes(1);
    expect(document.body.childNodes.length).toBe(0);
  });
});
