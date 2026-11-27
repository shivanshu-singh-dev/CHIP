import { AbdmApiError } from '../abdm/errorNormalizer.js';

export const AADHAAR_RE = /^\d{12}$/;
export const OTP_RE = /^\d{6}$/;
export const MOBILE_RE = /^[1-9]\d{9}$/;
export const ABHA_NUMBER_RE = /^\d{2}-\d{4}-\d{4}-\d{4}$/;

export function assertValidAadhaar(aadhaarNumber) {
  if (typeof aadhaarNumber !== 'string' || !AADHAAR_RE.test(aadhaarNumber.trim())) {
    throw new AbdmApiError({
      message: 'Aadhaar Number is not valid',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-AADHAAR',
      abdmMessage: 'Aadhaar Number is not valid'
    });
  }
  return aadhaarNumber.trim();
}

export function assertValidOtp(otp) {
  if (typeof otp !== 'string' || !OTP_RE.test(otp.trim())) {
    throw new AbdmApiError({
      message: 'OTP must be exactly 6 numeric digits.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-OTP',
      abdmMessage: 'OTP must be exactly 6 numeric digits.'
    });
  }
  return otp.trim();
}

export function assertValidMobile(mobile) {
  if (typeof mobile !== 'string' || !MOBILE_RE.test(mobile.trim())) {
    throw new AbdmApiError({
      message: 'Mobile number must be 10 digits starting with 1-9.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-MOBILE',
      abdmMessage: 'Mobile number must be 10 digits starting with 1-9.'
    });
  }
  return mobile.trim();
}

export function assertValidAbhaNumber(abhaNumber) {
  if (typeof abhaNumber !== 'string' || !ABHA_NUMBER_RE.test(abhaNumber.trim())) {
    throw new AbdmApiError({
      message: 'ABHA number must be in NN-NNNN-NNNN-NNNN format.',
      httpStatus: 400,
      abdmCode: 'CHIP-INVALID-ABHA-NUMBER',
      abdmMessage: 'ABHA number must be in NN-NNNN-NNNN-NNNN format.'
    });
  }
  return abhaNumber.trim();
}
