# Official validator

The product runs the KoSIT validator on every stored invoice XML.

- Validator: KoSIT Validator 1.6.3, Apache License 2.0
  https://github.com/itplr-kosit/validator
- Configuration: XRechnung 3.0.2 validator configuration 2026-08-31
  https://github.com/itplr-kosit/validator-configuration-xrechnung
- XRechnung Schematron rules: Apache License 2.0
- EN 16931 Schematron rules: European Union Public Licence 1.2
  https://github.com/ConnectingEurope/eInvoicing-EN16931
- Saxon-HE, bundled in the validator program: Mozilla Public License 2.0

The validator files are installed into `.pipeline/` and are not part of the
source code in this repository. They are not modified.

This note is not a lawyer's opinion.
