import fs from 'node:fs';
import path from 'node:path';
import {
  generateMinimalPdfBuffer,
  generateSolidPngBuffer,
} from '../../../scripts/seed/png';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests/e2e/fixtures');

export interface FixtureFilePaths {
  avatarPng: string;
  portfolioPng: string;
  nidFrontPng: string;
  nidBackPng: string;
  tradeLicensePdf: string;
  replacementLicensePng: string;
}

export function ensureTestFixtureFiles(): FixtureFilePaths {
  fs.mkdirSync(FIXTURES_DIR, { recursive: true });

  const paths: FixtureFilePaths = {
    avatarPng: path.join(FIXTURES_DIR, 'sample-avatar.png'),
    portfolioPng: path.join(FIXTURES_DIR, 'sample-portfolio.png'),
    nidFrontPng: path.join(FIXTURES_DIR, 'sample-nid-front.png'),
    nidBackPng: path.join(FIXTURES_DIR, 'sample-nid-back.png'),
    tradeLicensePdf: path.join(FIXTURES_DIR, 'sample-trade-license.pdf'),
    replacementLicensePng: path.join(FIXTURES_DIR, 'sample-license-clear.png'),
  };

  if (!fs.existsSync(paths.avatarPng)) {
    fs.writeFileSync(paths.avatarPng, generateSolidPngBuffer(96, 96, [15, 118, 110]));
  }
  if (!fs.existsSync(paths.portfolioPng)) {
    fs.writeFileSync(
      paths.portfolioPng,
      generateSolidPngBuffer(160, 120, [217, 119, 6])
    );
  }
  if (!fs.existsSync(paths.nidFrontPng)) {
    fs.writeFileSync(
      paths.nidFrontPng,
      generateSolidPngBuffer(120, 80, [20, 83, 45])
    );
  }
  if (!fs.existsSync(paths.nidBackPng)) {
    fs.writeFileSync(
      paths.nidBackPng,
      generateSolidPngBuffer(120, 80, [30, 58, 138])
    );
  }
  if (!fs.existsSync(paths.tradeLicensePdf)) {
    fs.writeFileSync(
      paths.tradeLicensePdf,
      generateMinimalPdfBuffer('PlanKori Trade License Fixture')
    );
  }
  if (!fs.existsSync(paths.replacementLicensePng)) {
    fs.writeFileSync(
      paths.replacementLicensePng,
      generateSolidPngBuffer(140, 100, [124, 45, 18])
    );
  }

  return paths;
}
