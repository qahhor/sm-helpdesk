SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_cdn_purges VALIDATE CONSTRAINT hdk_cdn_purges_c1;
ALTER TABLE hdk_cdn_purges VALIDATE CONSTRAINT hdk_cdn_purges_c2;
