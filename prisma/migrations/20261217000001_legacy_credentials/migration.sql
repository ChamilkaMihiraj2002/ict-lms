-- Discard unusable legacy credentials and the published demo admin password.
-- This bcrypt digest was generated from 256 random bits and the input discarded.
UPDATE "User" SET password = '$2b$12$d5SKSi0izsp.g9MC2ffdE.VcG1VBDdqjjHMLv/HDJckyWbQx5.3bi' WHERE password !~ '^\$2[aby]\$(0[4-9]|[12][0-9]|3[01])\$[./A-Za-z0-9]{53}$' OR lower(email) = 'admin@ict.lk';
ALTER TABLE "User" ADD CONSTRAINT "User_password_bcrypt" CHECK (password ~ '^\$2[aby]\$(0[4-9]|[12][0-9]|3[01])\$[./A-Za-z0-9]{53}$');
