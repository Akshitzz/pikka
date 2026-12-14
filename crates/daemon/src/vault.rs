//! Encrypted task records. Never fall back to saving plaintext.
use std::io;

#[cfg(windows)]
fn transform(data: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    if data.is_empty() {
        return Err(io::Error::other("Empty record"));
    }
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into().map_err(io::Error::other)?,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // DPAPI borrows input during the call and allocates output via LocalAlloc.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        if output.pbData.is_null() {
            return Err(io::Error::other("Empty result"));
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(bytes)
    }
}

#[cfg(unix)]
fn transform(data: &[u8], encrypt: bool) -> io::Result<Vec<u8>> {
    use chacha20poly1305::{
        KeyInit, XChaCha20Poly1305,
        aead::{Aead, AeadCore, OsRng},
    };
    use std::{fs, io::Write, os::unix::fs::OpenOptionsExt};
    let dir = super::repositories::data_dir()?;
    let path = dir.join("tasks.key");
    if encrypt && !path.exists() {
        let key = XChaCha20Poly1305::generate_key(&mut OsRng);
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)?;
        file.write_all(&key)?;
        file.sync_all()?;
    }
    let invalid = || io::Error::other("Cannot unlock task data");
    let cipher = XChaCha20Poly1305::new_from_slice(&fs::read(path)?).map_err(|_| invalid())?;
    if encrypt {
        let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        let mut sealed = nonce.to_vec();
        sealed.extend(cipher.encrypt(&nonce, data).map_err(|_| invalid())?);
        Ok(sealed)
    } else {
        let (nonce, sealed) = data.split_at_checked(24).ok_or_else(invalid)?;
        cipher.decrypt(nonce.into(), sealed).map_err(|_| invalid())
    }
}
pub fn seal(data: &[u8]) -> io::Result<Vec<u8>> {
    transform(data, true)
}
pub fn open(data: &[u8]) -> io::Result<Vec<u8>> {
    transform(data, false)
}

#[test]
fn rejects_tampering() {
    let mut data = seal(b"task brief").unwrap();
    assert_eq!(open(&data).unwrap(), b"task brief");
    let index = data.len() / 2;
    data[index] ^= 1;
    assert!(open(&data).is_err());
}
