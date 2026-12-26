"""Input errors whose text is written for the API caller."""


class PublicValueError(ValueError):
    """Invalid caller input.

    ``public_message`` is returned in responses: pass fixed text, optionally naming the caller's own
    field, and never the text of another exception.
    """

    def __init__(self, public_message):
        super().__init__(public_message)
        self.public_message = public_message
