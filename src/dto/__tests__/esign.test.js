import EsignConverter from '../esign';

jest.mock('../../helpers/util', () => ({ t: value => value }));

describe('EsignConverter', () => {
  describe('getCertificateForModal', () => {
    it('keeps all legacy modal fields and adds serialNumber, validFrom, validTo in ISO-8601', async () => {
      const from = new Date('2025-01-10T08:30:00.000Z');
      const to = new Date('2026-01-10T08:30:00.000Z');
      const rawCert = {
        serialNumber: 'SN-12345',
        thumbprint: 'THUMB-ABC',
        validPeriod: { from, to },
        privateKey: { ProviderName: Promise.resolve('Crypto-Pro GOST R 34.10-2012') },
        friendlySubjectInfo: () => [
          { code: 'CN', text: 'Ivanov Ivan' },
          { code: 'O', text: 'ACME LLC' }
        ],
        friendlyIssuerInfo: () => [{ code: 'CN', text: 'Test CA' }]
      };

      const modalCert = await EsignConverter.getCertificateForModal(rawCert);

      expect(modalCert).toEqual(
        expect.objectContaining({
          id: 'SN-12345',
          serialNumber: 'SN-12345',
          thumbprint: 'THUMB-ABC',
          subject: 'Ivanov Ivan',
          issuer: 'Test CA',
          validFrom: '2025-01-10T08:30:00.000Z',
          validTo: '2026-01-10T08:30:00.000Z',
          provider: 'Crypto-Pro GOST R 34.10-2012'
        })
      );
      expect(modalCert.dateFrom).toBeTruthy();
      expect(modalCert.dateTo).toBeTruthy();
      expect(modalCert.name).toContain('Ivanov Ivan');
    });
  });

  describe('getCertificateMetadata', () => {
    it('returns normalized metadata with ISO dates and explicit signType/signedAt', () => {
      const metadata = EsignConverter.getCertificateMetadata(
        {
          id: 'ID-1',
          serialNumber: 'SER-999',
          subject: 'Petrov Petr',
          validFrom: '2025-02-01T00:00:00.000Z',
          validTo: '2027-02-01T00:00:00.000Z'
        },
        { signType: 'CADES_X_LONG', signedAt: '2026-05-01T12:00:00.000Z' }
      );

      expect(metadata).toEqual({
        certOwner: 'Petrov Petr',
        certSerial: 'SER-999',
        validFrom: '2025-02-01T00:00:00.000Z',
        validTo: '2027-02-01T00:00:00.000Z',
        signType: 'CADES_X_LONG',
        signedAt: '2026-05-01T12:00:00.000Z'
      });
    });

    it('falls back to friendlySubjectInfo (CN -> SN+G -> O -> name) and parses DD.MM.YYYY HH:mm:ss dates', () => {
      const fromFio = EsignConverter.getCertificateMetadata(
        {
          id: 'ID-FIO',
          dateFrom: '01.03.2025 10:15:30',
          dateTo: '01.03.2026 10:15:30',
          friendlySubjectInfo: [
            { code: 'SN', text: 'Sidorov' },
            { code: 'G', text: 'Sergey' },
            { code: 'O', text: 'Fallback Org' }
          ]
        },
        { devMode: 'stub', signedAt: '2026-05-01T12:00:00.000Z' }
      );

      expect(fromFio.certOwner).toBe('Sidorov Sergey');
      expect(fromFio.certSerial).toBe('ID-FIO');
      expect(fromFio.signType).toBe('STUB');
      expect(new Date(fromFio.validFrom).toISOString()).toBe(fromFio.validFrom);
      expect(new Date(fromFio.validTo).toISOString()).toBe(fromFio.validTo);

      const fromOrg = EsignConverter.getCertificateMetadata(
        {
          friendlySubjectInfo: [{ code: 'O', text: 'Only Org LLC' }]
        },
        { devMode: 'remote' }
      );
      expect(fromOrg.certOwner).toBe('Only Org LLC');
      expect(fromOrg.signType).toBe('REMOTE_DEV');

      const fromName = EsignConverter.getCertificateMetadata({ name: 'Cert Name Fallback' });
      expect(fromName.certOwner).toBe('Cert Name Fallback');
      expect(fromName.signType).toBe('CADES_BES');
      expect(new Date(fromName.signedAt).toISOString()).toBe(fromName.signedAt);
    });
  });
});
