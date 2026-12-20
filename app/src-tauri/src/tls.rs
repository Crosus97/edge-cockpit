// HTTPS for phones and tablets. A browser keeps a screen on (the Screen Wake Lock API) only for
// a secure page, and a tablet on the cockpit is never touched while flying. The console makes its
// own certificate authority the first time, kept next to the phone list, and issues a server
// certificate from it for the PC's name and address. Each device trusts the authority once
// (Settings shows how); from then on the console opens over https with no warning.
//
// The authority's key never leaves the PC. Its certificate is limited to this PC by what it
// signs: a server certificate for edge-cockpit.local, localhost and the PC's own addresses.

use rcgen::{BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, IsCa, Issuer, KeyPair, KeyUsagePurpose, SanType};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use time::{Duration, OffsetDateTime};

/// ring needs no C toolchain or NASM on the build machine; rustls marks it deprecated only for
/// lacking post-quantum key exchange, which a LAN page for a tablet doesn't need.
#[allow(deprecated)]
fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

const CA_NAME: &str = "Edge Cockpit local CA";
/// Under the 398 days browsers accept for a server certificate; a fresh one is made at each start.
const LEAF_DAYS: i64 = 397;

pub struct Tls {
    ca_der: Vec<u8>,
    ca_key: KeyPair,
    /// The acceptor and the addresses its certificate names; made again when they change.
    cached: Mutex<Option<(Vec<IpAddr>, tokio_rustls::TlsAcceptor)>>,
}

fn ca_params() -> CertificateParams {
    let mut p = CertificateParams::default();
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, CA_NAME);
    dn.push(DnType::OrganizationName, "Edge Cockpit");
    p.distinguished_name = dn;
    p.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    p.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign, KeyUsagePurpose::DigitalSignature];
    p.not_before = rcgen::date_time_ymd(2026, 1, 1);
    p.not_after = rcgen::date_time_ymd(2046, 1, 1);
    p
}

fn files(dir: &Path) -> (PathBuf, PathBuf) {
    (dir.join("tls-ca.der"), dir.join("tls-ca-key.pem"))
}

impl Tls {
    /// The authority kept in `dir`, made there the first time. None if it can't be read or made.
    pub fn load(dir: &Path) -> Option<Tls> {
        let (cert_f, key_f) = files(dir);
        if let (Ok(der), Ok(pem)) = (std::fs::read(&cert_f), std::fs::read_to_string(&key_f)) {
            if let Ok(key) = KeyPair::from_pem(&pem) {
                return Some(Tls { ca_der: der, ca_key: key, cached: Mutex::new(None) });
            }
        }
        let key = KeyPair::generate().ok()?;
        let cert = ca_params().self_signed(&key).ok()?;
        std::fs::create_dir_all(dir).ok()?;
        std::fs::write(&cert_f, cert.der()).ok()?;
        std::fs::write(&key_f, key.serialize_pem()).ok()?;
        Some(Tls { ca_der: cert.der().to_vec(), ca_key: key, cached: Mutex::new(None) })
    }

    /// The authority's certificate, for a device to install.
    pub fn ca_der(&self) -> &[u8] {
        &self.ca_der
    }

    /// An acceptor whose certificate names `ips` (with edge-cockpit.local and localhost).
    pub fn acceptor(&self, ips: &[IpAddr]) -> Option<tokio_rustls::TlsAcceptor> {
        let mut want: Vec<IpAddr> = ips.to_vec();
        want.sort();
        want.dedup();
        let mut c = self.cached.lock().unwrap();
        if let Some((have, a)) = c.as_ref() {
            if *have == want {
                return Some(a.clone());
            }
        }
        let a = self.make(&want)?;
        *c = Some((want, a.clone()));
        Some(a)
    }

    fn make(&self, ips: &[IpAddr]) -> Option<tokio_rustls::TlsAcceptor> {
        let issuer = Issuer::new(ca_params(), &self.ca_key);
        let key = KeyPair::generate().ok()?;
        let mut p = CertificateParams::default();
        let mut dn = DistinguishedName::new();
        dn.push(DnType::CommonName, crate::phone::LOCAL_NAME);
        p.distinguished_name = dn;
        let mut sans = vec![SanType::DnsName(crate::phone::LOCAL_NAME.try_into().ok()?), SanType::DnsName("localhost".try_into().ok()?)];
        sans.extend(ips.iter().map(|ip| SanType::IpAddress(*ip)));
        sans.push(SanType::IpAddress(IpAddr::from([127, 0, 0, 1])));
        p.subject_alt_names = sans;
        p.key_usages = vec![KeyUsagePurpose::DigitalSignature, KeyUsagePurpose::KeyEncipherment];
        p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        p.use_authority_key_identifier_extension = true;
        let now = OffsetDateTime::now_utc();
        p.not_before = now - Duration::days(1);
        p.not_after = now + Duration::days(LEAF_DAYS);
        let cert = p.signed_by(&key, &issuer).ok()?;
        let chain = vec![cert.der().clone(), self.ca_der.clone().into()];
        let pk = rustls::pki_types::PrivateKeyDer::Pkcs8(key.serialize_der().into());
        let mut cfg = rustls::ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .ok()?
            .with_no_client_auth()
            .with_single_cert(chain, pk)
            .ok()?;
        cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
        Some(tokio_rustls::TlsAcceptor::from(Arc::new(cfg)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The authority is made once and kept; a client that trusts it reaches the console by address
    /// and by name, and one that doesn't is turned away.
    #[test]
    fn issues_from_a_kept_authority() {
        let dir = std::env::temp_dir().join(format!("ec-tls-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let first = Tls::load(&dir).unwrap();
        let again = Tls::load(&dir).unwrap();
        assert_eq!(first.ca_der(), again.ca_der());
        let ip: IpAddr = "192.168.1.20".parse().unwrap();
        let acc = again.acceptor(&[ip]).unwrap();

        tauri::async_runtime::block_on(async {
            for (name, trust, ok) in [("192.168.1.20", true, true), ("edge-cockpit.local", true, true), ("10.0.0.9", true, false), ("192.168.1.20", false, false)] {
                let (c, s) = tokio::io::duplex(1 << 16);
                let acc = acc.clone();
                let server = tauri::async_runtime::spawn(async move { acc.accept(s).await.is_ok() });
                let mut roots = rustls::RootCertStore::empty();
                if trust {
                    roots.add(first.ca_der().to_vec().into()).unwrap();
                } else {
                    let other = KeyPair::generate().unwrap();
                    roots.add(ca_params().self_signed(&other).unwrap().der().clone()).unwrap();
                }
                let cfg = rustls::ClientConfig::builder_with_provider(provider())
                    .with_safe_default_protocol_versions()
                    .unwrap()
                    .with_root_certificates(roots)
                    .with_no_client_auth();
                let conn = tokio_rustls::TlsConnector::from(Arc::new(cfg));
                let got = conn.connect(rustls::pki_types::ServerName::try_from(name.to_string()).unwrap(), c).await.is_ok();
                assert_eq!(got, ok, "{name} trusted={trust}");
                let _ = server.await;
            }
        });
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
