// Identificação conservadora pelo fornecedor PCI; não usa nomes vindos da rede.
const LINKS = Object.freeze({
  NVIDIA: 'https://www.nvidia.com/Download/index.aspx',
  AMD: 'https://www.amd.com/en/support/download/drivers.html',
  Intel: 'https://www.intel.com/content/www/us/en/support/intel-driver-support-assistant.html'
});
function vendorOf(pnpId) {
  const m = String(pnpId || '').toUpperCase().match(/(?:^|\\|&)VEN_([0-9A-F]{4})(?:&|\\|$)/);
  return m ? ({ '10DE': 'NVIDIA', '1002': 'AMD', '1022': 'AMD', '8086': 'Intel' }[m[1]] || null) : null;
}
function normalizeGpu(data) {
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return rows.filter(x => x && typeof x === 'object').map(x => ({
    name: String(x.Name || 'Adaptador de vídeo'), vendor: vendorOf(x.PNPDeviceID),
    driver: String(x.DriverVersion || ''), driverDate: String(x.DriverDate || ''),
    errorCode: Number.isInteger(x.ConfigManagerErrorCode) ? x.ConfigManagerErrorCode : null
  }));
}
module.exports = { LINKS, vendorOf, normalizeGpu };
