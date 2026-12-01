export interface BdDistrict {
  name_en: string;
  name_bn: string;
  division: BdDivisionName;
}

export interface BdDivision {
  name_en: BdDivisionName;
  name_bn: string;
  districts: readonly Omit<BdDistrict, 'division'>[];
}

export const BD_DIVISION_NAMES = [
  'Barishal',
  'Chattogram',
  'Dhaka',
  'Khulna',
  'Mymensingh',
  'Rajshahi',
  'Rangpur',
  'Sylhet',
] as const;

export type BdDivisionName = (typeof BD_DIVISION_NAMES)[number];

export const BD_DIVISIONS: readonly BdDivision[] = [
  {
    name_en: 'Barishal',
    name_bn: 'বরিশাল',
    districts: [
      { name_en: 'Barguna', name_bn: 'বরগুনা' },
      { name_en: 'Barishal', name_bn: 'বরিশাল' },
      { name_en: 'Bhola', name_bn: 'ভোলা' },
      { name_en: 'Jhalokati', name_bn: 'ঝালকাঠি' },
      { name_en: 'Patuakhali', name_bn: 'পটুয়াখালী' },
      { name_en: 'Pirojpur', name_bn: 'পিরোজপুর' },
    ],
  },
  {
    name_en: 'Chattogram',
    name_bn: 'চট্টগ্রাম',
    districts: [
      { name_en: 'Bandarban', name_bn: 'বান্দরবান' },
      { name_en: 'Brahmanbaria', name_bn: 'ব্রাহ্মণবাড়িয়া' },
      { name_en: 'Chandpur', name_bn: 'চাঁদপুর' },
      { name_en: 'Chattogram', name_bn: 'চট্টগ্রাম' },
      { name_en: "Cox's Bazar", name_bn: 'কক্সবাজার' },
      { name_en: 'Cumilla', name_bn: 'কুমিল্লা' },
      { name_en: 'Feni', name_bn: 'ফেনী' },
      { name_en: 'Khagrachhari', name_bn: 'খাগড়াছড়ি' },
      { name_en: 'Lakshmipur', name_bn: 'লক্ষ্মীপুর' },
      { name_en: 'Noakhali', name_bn: 'নোয়াখালী' },
      { name_en: 'Rangamati', name_bn: 'রাঙ্গামাটি' },
    ],
  },
  {
    name_en: 'Dhaka',
    name_bn: 'ঢাকা',
    districts: [
      { name_en: 'Dhaka', name_bn: 'ঢাকা' },
      { name_en: 'Faridpur', name_bn: 'ফরিদপুর' },
      { name_en: 'Gazipur', name_bn: 'গাজীপুর' },
      { name_en: 'Gopalganj', name_bn: 'গোপালগঞ্জ' },
      { name_en: 'Kishoreganj', name_bn: 'কিশোরগঞ্জ' },
      { name_en: 'Madaripur', name_bn: 'মাদারীপুর' },
      { name_en: 'Manikganj', name_bn: 'মানিকগঞ্জ' },
      { name_en: 'Munshiganj', name_bn: 'মুন্সিগঞ্জ' },
      { name_en: 'Narayanganj', name_bn: 'নারায়ণগঞ্জ' },
      { name_en: 'Narsingdi', name_bn: 'নরসিংদী' },
      { name_en: 'Rajbari', name_bn: 'রাজবাড়ী' },
      { name_en: 'Shariatpur', name_bn: 'শরীয়তপুর' },
      { name_en: 'Tangail', name_bn: 'টাঙ্গাইল' },
    ],
  },
  {
    name_en: 'Khulna',
    name_bn: 'খুলনা',
    districts: [
      { name_en: 'Bagerhat', name_bn: 'বাগেরহাট' },
      { name_en: 'Chuadanga', name_bn: 'চুয়াডাঙ্গা' },
      { name_en: 'Jashore', name_bn: 'যশোর' },
      { name_en: 'Jhenaidah', name_bn: 'ঝিনাইদহ' },
      { name_en: 'Khulna', name_bn: 'খুলনা' },
      { name_en: 'Kushtia', name_bn: 'কুষ্টিয়া' },
      { name_en: 'Magura', name_bn: 'মাগুরা' },
      { name_en: 'Meherpur', name_bn: 'মেহেরপুর' },
      { name_en: 'Narail', name_bn: 'নড়াইল' },
      { name_en: 'Satkhira', name_bn: 'সাতক্ষীরা' },
    ],
  },
  {
    name_en: 'Mymensingh',
    name_bn: 'ময়মনসিংহ',
    districts: [
      { name_en: 'Jamalpur', name_bn: 'জামালপুর' },
      { name_en: 'Mymensingh', name_bn: 'ময়মনসিংহ' },
      { name_en: 'Netrokona', name_bn: 'নেত্রকোণা' },
      { name_en: 'Sherpur', name_bn: 'শেরপুর' },
    ],
  },
  {
    name_en: 'Rajshahi',
    name_bn: 'রাজশাহী',
    districts: [
      { name_en: 'Bogura', name_bn: 'বগুড়া' },
      { name_en: 'Chapainawabganj', name_bn: 'চাঁপাইনবাবগঞ্জ' },
      { name_en: 'Joypurhat', name_bn: 'জয়পুরহাট' },
      { name_en: 'Naogaon', name_bn: 'নওগাঁ' },
      { name_en: 'Natore', name_bn: 'নাটোর' },
      { name_en: 'Pabna', name_bn: 'পাবনা' },
      { name_en: 'Rajshahi', name_bn: 'রাজশাহী' },
      { name_en: 'Sirajganj', name_bn: 'সিরাজগঞ্জ' },
    ],
  },
  {
    name_en: 'Rangpur',
    name_bn: 'রংপুর',
    districts: [
      { name_en: 'Dinajpur', name_bn: 'দিনাজপুর' },
      { name_en: 'Gaibandha', name_bn: 'গাইবান্ধা' },
      { name_en: 'Kurigram', name_bn: 'কুড়িগ্রাম' },
      { name_en: 'Lalmonirhat', name_bn: 'লালমনিরহাট' },
      { name_en: 'Nilphamari', name_bn: 'নীলফামারী' },
      { name_en: 'Panchagarh', name_bn: 'পঞ্চগড়' },
      { name_en: 'Rangpur', name_bn: 'রংপুর' },
      { name_en: 'Thakurgaon', name_bn: 'ঠাকুরগাঁও' },
    ],
  },
  {
    name_en: 'Sylhet',
    name_bn: 'সিলেট',
    districts: [
      { name_en: 'Habiganj', name_bn: 'হবিগঞ্জ' },
      { name_en: 'Moulvibazar', name_bn: 'মৌলভীবাজার' },
      { name_en: 'Sunamganj', name_bn: 'সুনামগঞ্জ' },
      { name_en: 'Sylhet', name_bn: 'সিলেট' },
    ],
  },
] as const;

export const BD_DISTRICTS: readonly BdDistrict[] = BD_DIVISIONS.flatMap(
  (division) =>
    division.districts.map((district) => ({
      name_en: district.name_en,
      name_bn: district.name_bn,
      division: division.name_en,
    }))
);

const DIVISION_MAP = new Map<string, BdDivision>(
  BD_DIVISIONS.map((d) => [d.name_en, d])
);

const DISTRICT_MAP = new Map<string, BdDistrict>(
  BD_DISTRICTS.map((d) => [d.name_en, d])
);

export function isValidDivision(value: unknown): value is BdDivisionName {
  return typeof value === 'string' && DIVISION_MAP.has(value);
}

export function getDistrictsByDivision(
  divisionNameEn: string | null | undefined
): readonly Omit<BdDistrict, 'division'>[] {
  if (!divisionNameEn) {
    return [];
  }
  return DIVISION_MAP.get(divisionNameEn)?.districts ?? [];
}

export function isValidDistrictForDivision(
  divisionNameEn: string | null | undefined,
  districtNameEn: string | null | undefined
): boolean {
  if (!divisionNameEn || !districtNameEn) {
    return false;
  }
  const district = DISTRICT_MAP.get(districtNameEn);
  return Boolean(district && district.division === divisionNameEn);
}

export function getDivisionLabel(
  divisionNameEn: string | null | undefined,
  locale: string
): string {
  if (!divisionNameEn) {
    return '';
  }
  const division = DIVISION_MAP.get(divisionNameEn);
  if (!division) {
    return divisionNameEn;
  }
  return locale === 'bn' ? division.name_bn : division.name_en;
}

export function getDistrictLabel(
  districtNameEn: string | null | undefined,
  locale: string
): string {
  if (!districtNameEn) {
    return '';
  }
  const district = DISTRICT_MAP.get(districtNameEn);
  if (!district) {
    return districtNameEn;
  }
  return locale === 'bn' ? district.name_bn : district.name_en;
}
