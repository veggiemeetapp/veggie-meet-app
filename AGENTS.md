# Architecture rules

- Native iOS OAuth must read optional PKCE flow IDs defensively and pass exchange options only when a flow ID exists, because installed auth-library versions differ in flow-ID support.