# Parents sign in with Google; kids use PINs on linked devices

Parents sign in with Google accounts through Firebase Authentication. Only email addresses on a deploy-time allowlist are accepted. The app stores no passwords and sends no email, and a co-parent is just a second allowlisted address. Kids have no Google sign-in: a parent links a device to the family, and kids switch onto it with their PIN.
